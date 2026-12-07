// Sends bulk messages in the background (docs/superpowers/specs/2026-12-07-bulk-messages-design.md).
// runDue() is started by the route right after a send is confirmed (via after()) and every minute by
// /api/cron/bulk-messages, so a restart or PM2 reload only pauses a send. Every step that could be done twice is a
// conditional update that only one caller wins: starting a scheduled send, and taking each recipient row. Two PM2
// instances can run this at once and still send each message once.
import type { PrismaClient } from '@prisma/client'
import { estimate, resolveAudience, type BulkFilters, type BulkTexts, type ChannelMode, type Draft } from '@/lib/bulk-audience'
import { getBulkSettings } from '@/lib/bulk-message-settings'
import { bulkMessageEmail } from '@/lib/bulk-message-email'
import { kudiBalance } from '@/lib/kudisms-balance'
import { sendSMS } from '@/lib/kudisms'
import { sendMail } from '@/lib/mail'
import { prisma } from '@/lib/prisma'

export const STOP_AFTER_FAILURES = 5 // texts in a row: KudiSMS is down or out of credit
// A row still "Sending" after this long belongs to a process that died; it is given back once. Longer than any single
// send can take (KudiSMS times out at 9 s; nodemailer's socket timeout is 10 min), so a slow send is never doubled.
export const STUCK_AFTER_MS = 15 * 60_000
const SMS_GAP_MS = 300
const BATCH = 20 // small, so sends take turns and due ones start quickly
const FINISH_TRIES = 4

export type SendRow = { id: string; filters: BulkFilters; channelMode: ChannelMode; emailSubject: string | null } & BulkTexts
export type RecipientRow = { id: string; kind: 'customer' | 'agent'; name: string; channel: 'sms' | 'email'; to: string; body: string; pages: number }
/** Unknown: the gateway timed out, so the text may have gone. Retry leaves these alone so nobody pays twice. */
export type Outcome = 'Sent' | 'Failed' | 'Unknown'

/** What runDue needs from the database; the Prisma version is below, tests use an in-memory one. */
export interface BulkStore {
  dueScheduled(now: Date): Promise<string[]>
  /** Scheduled → Sending and write its recipients, all or nothing; false if someone else started it first. */
  startWith(id: string, drafts: Draft[], now: Date): Promise<boolean>
  loadSend(id: string): Promise<SendRow | null>
  /** Scheduled → NotSent; false if it was no longer scheduled. */
  markNotSent(id: string, reason: string, now: Date): Promise<boolean>
  sendingIds(): Promise<string[]>
  releaseStuck(before: Date): Promise<number>
  waiting(id: string, limit: number): Promise<RecipientRow[]>
  /** Waiting → Sending, only while the send itself is still Sending (so a Stopped send stops every instance). */
  claimRow(rowId: string, now: Date): Promise<boolean>
  finishRow(sendId: string, rowId: string, r: { outcome: Outcome; error?: string; pages: number }, now: Date): Promise<void>
  stop(id: string, reason: string): Promise<void>
  finishIfDone(id: string, now: Date): Promise<void>
}

export type SendDeps = {
  store: BulkStore
  resolve: (f: BulkFilters, mode: ChannelMode, texts: BulkTexts) => Promise<Draft[]>
  pricePerPage: () => Promise<number>
  balance: () => Promise<number | null>
  sendSMS: (to: string, body: string) => Promise<{ success: boolean; error?: string }>
  sendEmail: (to: string, subject: string, html: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
  /** Wait before retrying a failed bookkeeping write (SQLite "database is locked"). */
  retryDelay: (attempt: number) => Promise<void>
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? ''
const isTimeout = (error?: string) => !!error && /timeout/i.test(error)
const errText = (e: unknown) => (e instanceof Error ? e.message : 'unknown error')

/** Start one due send: work out who gets it, check price and balance, then claim it and write its rows together. */
async function startOne(deps: SendDeps, id: string, now: () => Date): Promise<'started' | 'notSent' | 'skipped'> {
  const { store } = deps
  const send = await store.loadSend(id)
  if (!send) return 'skipped'
  // Worked out while it is still Scheduled: if this fails it stays Scheduled and the next run tries again.
  const drafts = await deps.resolve(send.filters, send.channelMode, send)
  if (!drafts.length) return (await store.markNotSent(id, 'Nobody in this group could be reached on the day', now())) ? 'notSent' : 'skipped'
  const price = await deps.pricePerPage()
  const est = estimate(drafts, price)
  if (est.sms > 0 && price <= 0) return (await store.markNotSent(id, 'SMS price not set', now())) ? 'notSent' : 'skipped'
  const bal = est.smsPages ? await deps.balance() : null
  if (bal !== null && est.cost > bal) return (await store.markNotSent(id, 'KudiSMS balance too low', now())) ? 'notSent' : 'skipped'
  return (await store.startWith(id, drafts, now())) ? 'started' : 'skipped'
}

async function finishWithRetry(deps: SendDeps, sendId: string, rowId: string, r: { outcome: Outcome; error?: string; pages: number }, now: () => Date) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await deps.store.finishRow(sendId, rowId, r, now())
    } catch (e) {
      // The message has gone; giving up here would let the stuck-row recovery send it again later.
      if (attempt >= FINISH_TRIES) throw e
      await deps.retryDelay(attempt)
    }
  }
}

/**
 * Start what's due, then send what's waiting, a batch from each send in turn. Due sends are started again between
 * batches, so an urgent notice scheduled while a long promo is going out starts within a batch, not after the promo.
 */
export async function runDue(deps: SendDeps = realDeps(), now: () => Date = () => new Date()): Promise<{ started: number; notSent: number; sent: number; failed: number }> {
  const out = { started: 0, notSent: 0, sent: 0, failed: 0 }
  const { store } = deps

  await store.releaseStuck(new Date(now().getTime() - STUCK_AFTER_MS))

  const startDue = async () => {
    for (const id of await store.dueScheduled(now())) {
      try {
        const r = await startOne(deps, id, now)
        if (r === 'started') out.started++
        if (r === 'notSent') out.notSent++
      } catch (e) {
        console.error('[bulk-messages] could not start', id, errText(e)) // stays Scheduled; the next run tries again
      }
    }
  }

  const sends = new Map<string, SendRow | null>()
  const failsInARow = new Map<string, number>()

  /** One batch of one send. Returns whether this instance sent anything. */
  const batch = async (id: string): Promise<boolean> => {
    if (!sends.has(id)) sends.set(id, await store.loadSend(id))
    const send = sends.get(id)
    if (!send) return false
    const rows = await store.waiting(id, BATCH)
    if (!rows.length) { await store.finishIfDone(id, now()); return false }
    let claimedAny = false
    for (const row of rows) {
      if (!(await store.claimRow(row.id, now()))) continue // the other instance has it, or the send was stopped
      claimedAny = true
      let outcome: Outcome = 'Failed'
      let error: string | undefined
      if (row.channel === 'sms') {
        // sms: bulk message chosen by the super admin
        const res = await deps.sendSMS(row.to, row.body)
        outcome = res.success ? 'Sent' : isTimeout(res.error) ? 'Unknown' : 'Failed'
        error = res.success ? undefined : res.error
      } else {
        try {
          const mail = bulkMessageEmail({ subject: send.emailSubject ?? '', body: row.body, firstName: firstWord(row.name), audience: row.kind })
          await deps.sendEmail(row.to, mail.subject, mail.html)
          outcome = 'Sent'
        } catch (e) {
          outcome = isTimeout(errText(e)) ? 'Unknown' : 'Failed'
          error = errText(e).slice(0, 200)
        }
      }
      await finishWithRetry(deps, id, row.id, { outcome, error, pages: row.channel === 'sms' ? row.pages : 0 }, now)
      if (outcome === 'Sent') out.sent++
      else out.failed++
      if (row.channel === 'sms') {
        const n = outcome === 'Failed' ? (failsInARow.get(id) ?? 0) + 1 : 0
        failsInARow.set(id, n)
        if (n >= STOP_AFTER_FAILURES) {
          await store.stop(id, `Stopped after ${STOP_AFTER_FAILURES} texts failed in a row. Check the KudiSMS balance, then press Retry.`)
          return true
        }
        await deps.sleep(SMS_GAP_MS)
      }
    }
    return claimedAny
  }

  await startDue()
  for (;;) {
    let progressed = false
    for (const id of await store.sendingIds()) {
      try {
        if (await batch(id)) progressed = true
      } catch (e) {
        console.error('[bulk-messages] send run failed', id, errText(e)) // rows left Sending are given back after STUCK_AFTER_MS
      }
      await startDue()
    }
    // Nothing this instance could take: everything is sent, stopped, or being sent by the other instance.
    if (!progressed) break
  }
  return out
}

// ── Prisma store ─────────────────────────────────────────────────────────────────────────────────────────────────

class LostClaim extends Error {}

export function prismaStore(db: PrismaClient): BulkStore {
  return {
    async dueScheduled(now) {
      const rows = await db.bulkMessage.findMany({ where: { status: 'Scheduled', scheduledAt: { lte: now } }, select: { id: true }, orderBy: { scheduledAt: 'asc' } })
      return rows.map(r => r.id)
    },
    async startWith(id, drafts, now) {
      const rows = drafts.map(d => ({ ...d, bulkMessageId: id }))
      try {
        await db.$transaction(async tx => {
          const claimed = await tx.bulkMessage.updateMany({ where: { id, status: 'Scheduled' }, data: { status: 'Sending', startedAt: now } })
          if (claimed.count !== 1) throw new LostClaim()
          for (let i = 0; i < rows.length; i += 500) await tx.bulkMessageRecipient.createMany({ data: rows.slice(i, i + 500) })
        }, { timeout: 60_000, maxWait: 10_000 })
        return true
      } catch (e) {
        if (e instanceof LostClaim) return false
        throw e
      }
    },
    async loadSend(id) {
      const m = await db.bulkMessage.findUnique({ where: { id }, select: { id: true, filters: true, channelMode: true, smsText: true, emailSubject: true, emailBody: true } })
      if (!m) return null
      return { ...m, filters: JSON.parse(m.filters) as BulkFilters, channelMode: m.channelMode as ChannelMode }
    },
    async markNotSent(id, reason, now) {
      const r = await db.bulkMessage.updateMany({ where: { id, status: 'Scheduled' }, data: { status: 'NotSent', notSentReason: reason, finishedAt: now } })
      return r.count === 1
    },
    async sendingIds() {
      const rows = await db.bulkMessage.findMany({ where: { status: 'Sending' }, select: { id: true }, orderBy: { startedAt: 'asc' } })
      return rows.map(r => r.id)
    },
    async releaseStuck(before) {
      const r = await db.bulkMessageRecipient.updateMany({ where: { status: 'Sending', claimedAt: { lt: before } }, data: { status: 'Waiting', claimedAt: null } })
      return r.count
    },
    async waiting(id, limit) {
      const rows = await db.bulkMessageRecipient.findMany({
        where: { bulkMessageId: id, status: 'Waiting' }, take: limit, orderBy: { id: 'asc' },
        select: { id: true, kind: true, name: true, channel: true, to: true, body: true, pages: true },
      })
      return rows.map(r => ({ ...r, kind: r.kind as RecipientRow['kind'], channel: r.channel as RecipientRow['channel'] }))
    },
    async claimRow(rowId, now) {
      const r = await db.bulkMessageRecipient.updateMany({ where: { id: rowId, status: 'Waiting', bulkMessage: { status: 'Sending' } }, data: { status: 'Sending', claimedAt: now } })
      return r.count === 1
    },
    async finishRow(sendId, rowId, r, now) {
      await db.$transaction([
        db.bulkMessageRecipient.update({ where: { id: rowId }, data: r.outcome === 'Sent' ? { status: 'Sent', sentAt: now, error: null } : { status: r.outcome, error: (r.error ?? 'Failed').slice(0, 200) } }),
        db.bulkMessage.update({
          where: { id: sendId },
          // An Unknown text may have gone, so its pages count toward the cost.
          data: r.outcome === 'Sent' ? { sentCount: { increment: 1 }, smsPagesSent: { increment: r.pages } }
            : r.outcome === 'Unknown' ? { smsPagesSent: { increment: r.pages } }
            : { failedCount: { increment: 1 } },
        }),
      ])
    },
    async stop(id, reason) {
      await db.bulkMessage.updateMany({ where: { id, status: 'Sending' }, data: { status: 'Stopped', notSentReason: reason } })
    },
    async finishIfDone(id, now) {
      const left = await db.bulkMessageRecipient.count({ where: { bulkMessageId: id, status: { in: ['Waiting', 'Sending'] } } })
      if (left === 0) await db.bulkMessage.updateMany({ where: { id, status: 'Sending' }, data: { status: 'Done', finishedAt: now } })
    },
  }
}

function realDeps(): SendDeps {
  return {
    store: prismaStore(prisma),
    resolve: async (f, mode, texts) => (await resolveAudience(prisma, f, mode, texts, { assignCodes: true })).recipients,
    pricePerPage: async () => (await getBulkSettings(prisma)).smsPricePerPage,
    balance: kudiBalance,
    sendSMS,
    // sendSMS does nothing outside production; sendMail would really send, so bulk email is held back the same way.
    sendEmail: async (to, subject, html) => { if (process.env.NODE_ENV === 'production') await sendMail({ to, subject, html }) },
    sleep: ms => new Promise(r => setTimeout(r, ms)),
    retryDelay: attempt => new Promise(r => setTimeout(r, 250 * 2 ** attempt)),
  }
}

let running = false
/** One run at a time in this process; the conditional claims cover the other PM2 instance. */
export async function runDueOnce(): Promise<Awaited<ReturnType<typeof runDue>> | null> {
  if (running) return null
  running = true
  try {
    return await runDue()
  } finally {
    running = false
  }
}
