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
export const STUCK_AFTER_MS = 10 * 60_000
const SMS_GAP_MS = 300
const BATCH = 50

export type SendRow = { id: string; filters: BulkFilters; channelMode: ChannelMode; emailSubject: string | null } & BulkTexts
export type RecipientRow = { id: string; kind: 'customer' | 'agent'; name: string; channel: 'sms' | 'email'; to: string; body: string; pages: number }

/** What runDue needs from the database; the Prisma version is below, tests use an in-memory one. */
export interface BulkStore {
  dueScheduled(now: Date): Promise<string[]>
  claimStart(id: string, now: Date): Promise<boolean>
  loadSend(id: string): Promise<SendRow | null>
  markNotSent(id: string, reason: string, now: Date): Promise<void>
  addRecipients(id: string, drafts: Draft[]): Promise<void>
  sendingIds(): Promise<string[]>
  releaseStuck(before: Date): Promise<number>
  waiting(id: string, limit: number): Promise<RecipientRow[]>
  claimRow(rowId: string, now: Date): Promise<boolean>
  finishRow(sendId: string, rowId: string, r: { ok: boolean; error?: string; pages: number }, now: Date): Promise<void>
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
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? ''

/** Start what's due, then send what's waiting. Returns what this run did. */
export async function runDue(deps: SendDeps = realDeps(), now: () => Date = () => new Date()): Promise<{ started: number; notSent: number; sent: number; failed: number }> {
  const out = { started: 0, notSent: 0, sent: 0, failed: 0 }
  const { store } = deps

  // A row taken by a process that then died stays "Sending"; give it back. This can repeat at most that one message.
  await store.releaseStuck(new Date(now().getTime() - STUCK_AFTER_MS))

  for (const id of await store.dueScheduled(now())) {
    if (!(await store.claimStart(id, now()))) continue // the other instance has it
    const send = await store.loadSend(id)
    if (!send) continue
    const drafts = await deps.resolve(send.filters, send.channelMode, send)
    const est = estimate(drafts, await deps.pricePerPage())
    if (!drafts.length) {
      await store.markNotSent(id, 'Nobody in this group could be reached on the day', now())
      out.notSent++
      continue
    }
    const bal = est.smsPages ? await deps.balance() : null
    if (bal !== null && est.cost > bal) {
      await store.markNotSent(id, 'KudiSMS balance too low', now())
      out.notSent++
      continue
    }
    await store.addRecipients(id, drafts)
    out.started++
  }

  for (const id of await store.sendingIds()) {
    const send = await store.loadSend(id)
    if (!send) continue
    let failsInARow = 0
    let stopped = false
    for (;;) {
      const rows = await store.waiting(id, BATCH)
      if (!rows.length) break
      for (const row of rows) {
        if (!(await store.claimRow(row.id, now()))) continue
        let ok = false
        let error: string | undefined
        if (row.channel === 'sms') {
          // sms: bulk message chosen by the super admin
          const res = await deps.sendSMS(row.to, row.body)
          ok = res.success
          error = res.error
        } else {
          try {
            const mail = bulkMessageEmail({ subject: send.emailSubject ?? '', body: row.body, firstName: firstWord(row.name), audience: row.kind })
            await deps.sendEmail(row.to, mail.subject, mail.html)
            ok = true
          } catch (e) {
            error = e instanceof Error ? e.message.slice(0, 200) : 'Email failed'
          }
        }
        await store.finishRow(id, row.id, { ok, error, pages: row.channel === 'sms' ? row.pages : 0 }, now())
        if (ok) { out.sent++; failsInARow = 0 } else { out.failed++; if (row.channel === 'sms') failsInARow++ }
        if (failsInARow >= STOP_AFTER_FAILURES) {
          await store.stop(id, `Stopped after ${STOP_AFTER_FAILURES} texts failed in a row. Check the KudiSMS balance, then press Retry.`)
          stopped = true
          break
        }
        if (row.channel === 'sms') await deps.sleep(SMS_GAP_MS)
      }
      if (stopped) break
    }
    if (!stopped) await store.finishIfDone(id, now())
  }
  return out
}

// ── Prisma store ─────────────────────────────────────────────────────────────────────────────────────────────────

export function prismaStore(db: PrismaClient): BulkStore {
  return {
    async dueScheduled(now) {
      const rows = await db.bulkMessage.findMany({ where: { status: 'Scheduled', scheduledAt: { lte: now } }, select: { id: true }, orderBy: { scheduledAt: 'asc' } })
      return rows.map(r => r.id)
    },
    async claimStart(id, now) {
      const r = await db.bulkMessage.updateMany({ where: { id, status: 'Scheduled' }, data: { status: 'Sending', startedAt: now } })
      return r.count === 1
    },
    async loadSend(id) {
      const m = await db.bulkMessage.findUnique({ where: { id }, select: { id: true, filters: true, channelMode: true, smsText: true, emailSubject: true, emailBody: true } })
      if (!m) return null
      return { ...m, filters: JSON.parse(m.filters) as BulkFilters, channelMode: m.channelMode as ChannelMode }
    },
    async markNotSent(id, reason, now) {
      await db.bulkMessage.update({ where: { id }, data: { status: 'NotSent', notSentReason: reason, finishedAt: now } })
    },
    async addRecipients(id, drafts) {
      for (let i = 0; i < drafts.length; i += 200) {
        await db.bulkMessageRecipient.createMany({ data: drafts.slice(i, i + 200).map(d => ({ ...d, bulkMessageId: id })) })
      }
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
      const r = await db.bulkMessageRecipient.updateMany({ where: { id: rowId, status: 'Waiting' }, data: { status: 'Sending', claimedAt: now } })
      return r.count === 1
    },
    async finishRow(sendId, rowId, r, now) {
      await db.$transaction([
        db.bulkMessageRecipient.update({ where: { id: rowId }, data: r.ok ? { status: 'Sent', sentAt: now, error: null } : { status: 'Failed', error: (r.error ?? 'Failed').slice(0, 200) } }),
        db.bulkMessage.update({ where: { id: sendId }, data: r.ok ? { sentCount: { increment: 1 }, smsPagesSent: { increment: r.pages } } : { failedCount: { increment: 1 } } }),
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
