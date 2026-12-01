// Safeguard 4 of in-app notifications: the nightly safety net (run from /api/cron/daily).
//  1. Backfill: rebuilds, from the records, every notification the live paths should have written in the last 48 hours,
//     with the SAME catalogue calls and dedupe keys, and writes only the ones that are missing. It counts and logs
//     them, so a missed live path shows up instead of hiding.
//  2. Scheduled: the date-based notices (plan ending in 7 days, plan ended, the agent's "plans end this week").
// It never duplicates: every write is an upsert on dedupeKey that doesn't overwrite.
import type { PrismaClient } from '@prisma/client'
import { notifications as N, notify, type NotificationEvent } from '@/lib/notifications'
import { logAudit } from '@/lib/audit'
import { runUncollectedReminders } from '@/lib/uncollected-reminders'
import { ajoSweepEvents } from '@/lib/ajo-notices'
import { depositRefOf } from '@/lib/fee-refund'
import { supportSweepEvents } from '@/lib/support-chat'

/** Bulk Savings stamps each day's transaction with this + the batch's first ref, so the batch is one notification. */
export const BULK_NOTE_PREFIX = 'Bulk Savings batch '
export const BACKFILL_HOURS = 48
const DAY = 86_400_000

type Cust = { id: string; agentId: string; firstName: string; lastName: string }
export interface SweepRows {
  /** What each saving (or Bulk Savings batch) paid toward a registration fee owed from savings, by its ref. */
  registrationParts?: Map<string, number>
  savings: { ref: string; amount: number; feeTaken: number; method: string | null; note: string | null; createdAt: Date; plan: { goal: string; source: string; customer: Cust }; paidByAgentId?: string | null; agent?: { name: string } }[]
  collections: { id: string; ref: string; status: string; netPayout: number; requestedAt: Date; agentApprovedAt: Date | null; decidedAt: Date | null; decidedBy: string | null; savingsPlan: { customer: Cust } }[]
  withdrawals: { id: string; agentId: string; amount: number; status: string; adminNote: string | null; decidedAt: Date | null }[]
  topUps: { ref: string; agentId: string; amount: number; createdAt: Date }[]
  customerRequests?: { id: string; agentId: string; status: string; firstName: string; lastName: string; customerCode: string | null; decidedAt: Date | null }[]
  customerPhotos?: { id: string; agentId: string; status: string; decidedAt: Date | null; customer: { firstName: string; lastName: string } }[]
  /** The office's asks for an agent's own new photo. askedAt for Requested, decidedAt for Approved/Rejected. */
  agentPhotos?: { id: string; agentId: string; status: string; askedAt: Date; decidedAt: Date | null }[]
  agentUpgrades?: { id: string; agentId: string; status: string; decidedAt: Date | null; createdAgentId: string | null; customer: { firstName: string; lastName: string } }[]
  /** Fee refunds, with the agent's returned share found from the ledger by the refunded deposit's ref. */
  monthlyAwards?: { id: string; agentId: string; amount: number; customersCounted: number; period: string; createdAt: Date }[]
  monthlyWinners?: { period: string; agentId: string; customersCounted: number; generatedAt: Date }[]
  feeRefunds?: { ref: string; agentId: string; amount: number; note: string | null; createdAt: Date; agentShare: number; plan: { goal: string; customer: Cust } }[]
}

const nameOf = (c: Cust) => `${c.firstName} ${c.lastName}`
const at = (events: NotificationEvent[], when: Date) => events.map(e => ({ ...e, at: when }))

/** The notifications the live paths write for these records. Each event only if it happened since `since`. */
export function backfillEvents(rows: SweepRows, opts: { since: Date; agentCodes?: Map<string, string> }): NotificationEvent[] {
  const inWindow = (d: Date | null): d is Date => !!d && d.getTime() >= opts.since.getTime()
  const out: NotificationEvent[] = []

  // Savings: a Bulk Savings batch is one notification keyed on its first ref; everything else is one per payment.
  const batches = new Map<string, SweepRows['savings']>()
  for (const s of rows.savings) {
    if (!inWindow(s.createdAt)) continue
    const batch = s.note?.startsWith(BULK_NOTE_PREFIX) ? s.note.slice(BULK_NOTE_PREFIX.length) : null
    if (batch) { batches.set(batch, [...(batches.get(batch) ?? []), s]); continue }
    const c = s.plan.customer
    out.push(...at(N.savingsReceived({
      ref: s.ref, customerId: c.id, agentId: c.agentId, customerName: nameOf(c), planGoal: s.plan.goal, amount: s.amount, fee: s.feeTaken, registrationFee: rows.registrationParts?.get(s.ref),
      onlineTransfer: s.plan.source === 'self' && s.method === 'Transfer', paidByAgent: s.paidByAgentId ? s.agent?.name ?? null : null,
    }), s.createdAt))
  }
  for (const [ref, days] of batches) {
    const c = days[0].plan.customer
    const sum = (f: (d: SweepRows['savings'][number]) => number) => Math.round(days.reduce((t, d) => t + f(d), 0) * 100) / 100
    out.push(...at(N.savingsReceived({
      ref, customerId: c.id, agentId: c.agentId, customerName: nameOf(c), planGoal: days[0].plan.goal,
      amount: sum(d => d.amount), fee: sum(d => d.feeTaken), registrationFee: rows.registrationParts?.get(ref), onlineTransfer: false, paidByAgent: days[0].paidByAgentId ? days[0].agent?.name ?? null : null,
    }), days[0].createdAt))
  }

  for (const r of rows.collections) {
    const c = r.savingsPlan.customer
    const facts = { id: r.id, customerId: c.id, agentId: c.agentId, customerName: nameOf(c), amount: r.netPayout }
    if (inWindow(r.requestedAt)) out.push(...at(N.collectionRequested({ ...facts, byCustomer: r.ref.startsWith('RED-') }), r.requestedAt))
    if (inWindow(r.agentApprovedAt)) out.push(...at(N.collectionApproved(facts), r.agentApprovedAt))
    if (inWindow(r.decidedAt) && r.status === 'Approved') out.push(...at(N.collectionPaid(facts), r.decidedAt))
    if (inWindow(r.decidedAt) && r.status === 'Rejected') {
      const byAgent = !!r.decidedBy && r.decidedBy === opts.agentCodes?.get(c.agentId)
      out.push(...at(N.collectionDeclined({ ...facts, byAgent, reason: byAgent ? 'Declined by your agent' : null }), r.decidedAt))
    }
  }

  for (const w of rows.withdrawals) {
    if (!inWindow(w.decidedAt)) continue
    if (w.status === 'Approved') out.push(...at(N.withdrawalPaid({ id: w.id, agentId: w.agentId, amount: w.amount }), w.decidedAt))
    if (w.status === 'Rejected') {
      const reason = w.adminNote?.startsWith('Auto-refund') ? 'The bank transfer didn’t go through.' : w.adminNote
      out.push(...at(N.withdrawalDeclined({ id: w.id, agentId: w.agentId, amount: w.amount, reason }), w.decidedAt))
    }
  }

  for (const t of rows.topUps) {
    if (inWindow(t.createdAt)) out.push(...at(N.walletFunded({ agentId: t.agentId, amount: t.amount, ref: t.ref }), t.createdAt))
  }

  for (const r of rows.customerRequests ?? []) {
    if (!inWindow(r.decidedAt)) continue
    const facts = { id: r.id, agentId: r.agentId, customerName: `${r.firstName} ${r.lastName}` }
    if (r.status === 'Approved' && r.customerCode) out.push(...at(N.customerRequestApproved({ ...facts, customerCode: r.customerCode }), r.decidedAt))
    if (r.status === 'Denied') out.push(...at(N.customerRequestDenied({ ...facts, decidedAt: r.decidedAt }), r.decidedAt))
  }

  for (const r of rows.customerPhotos ?? []) {
    if (!inWindow(r.decidedAt)) continue
    const facts = { id: r.id, agentId: r.agentId, customerName: `${r.customer.firstName} ${r.customer.lastName}` }
    if (r.status === 'Approved') out.push(...at(N.customerPhotoApproved(facts), r.decidedAt))
    if (r.status === 'Rejected') out.push(...at(N.customerPhotoRejected({ ...facts, decidedAt: r.decidedAt }), r.decidedAt))
    if (r.status === 'Requested') out.push(...at(N.customerPhotoRequested(facts), r.decidedAt))
  }

  for (const r of rows.agentPhotos ?? []) {
    const facts = { id: r.id, agentId: r.agentId }
    // Every request was asked once; a rejected or approved one was also decided.
    if (inWindow(r.askedAt)) out.push(...at(N.ownPhotoRequested(facts), r.askedAt))
    if (!inWindow(r.decidedAt)) continue
    if (r.status === 'Approved') out.push(...at(N.ownPhotoApproved(facts), r.decidedAt))
    if (r.status === 'Rejected') out.push(...at(N.ownPhotoRejected({ ...facts, decidedAt: r.decidedAt }), r.decidedAt))
  }

  for (const r of rows.agentUpgrades ?? []) {
    if (!inWindow(r.decidedAt)) continue
    const facts = { id: r.id, agentId: r.agentId, customerName: `${r.customer.firstName} ${r.customer.lastName}` }
    const code = r.createdAgentId ? opts.agentCodes?.get(r.createdAgentId) : undefined
    if (r.status === 'Approved' && r.createdAgentId && code) out.push(...at(N.agentUpgradeApproved({ ...facts, newAgentId: r.createdAgentId, newAgentCode: code }), r.decidedAt))
    if (r.status === 'Denied') out.push(...at(N.agentUpgradeDenied({ ...facts, decidedAt: r.decidedAt }), r.decidedAt))
  }

  for (const r of rows.feeRefunds ?? []) {
    if (!inWindow(r.createdAt)) continue
    const c = r.plan.customer
    out.push(...at(N.feeRefunded({ ref: r.ref, customerId: c.id, agentId: r.agentId, customerName: nameOf(c), planGoal: r.plan.goal, fee: r.amount, agentShare: r.agentShare }), r.createdAt))
  }

  for (const a of rows.monthlyAwards ?? []) {
    if (inWindow(a.createdAt)) out.push(...at(N.monthlyAwardPaid({ awardId: a.id, agentId: a.agentId, amount: a.amount, count: a.customersCounted, period: a.period }), a.createdAt))
  }
  for (const w of rows.monthlyWinners ?? []) {
    if (inWindow(w.generatedAt)) out.push(...at(N.agentOfTheMonth({ agentId: w.agentId, period: w.period, count: w.customersCounted }), w.generatedAt))
  }
  return out
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Date-based notices for plans still open (status Active): ending within 7 days, or already ended. */
export function scheduledEvents(
  plans: { id: string; goal: string; customerId: string; agentId: string; maturityDate: Date; cadence?: string }[],
  now: Date,
): NotificationEvent[] {
  const out: NotificationEvent[] = []
  const endingByAgent = new Map<string, number>()
  for (const p of plans) {
    const left = p.maturityDate.getTime() - now.getTime()
    if (left <= 0) out.push(...N.planEnded({ planId: p.id, customerId: p.customerId, goal: p.goal, ajo: p.cadence === 'ajo' }))
    else if (left <= 7 * DAY) {
      out.push(...N.planEndingSoon({ planId: p.id, customerId: p.customerId, goal: p.goal, maturityDate: p.maturityDate }))
      endingByAgent.set(p.agentId, (endingByAgent.get(p.agentId) ?? 0) + 1)
    }
  }
  for (const [agentId, count] of endingByAgent) out.push(...N.agentPlansEndingThisWeek({ agentId, count, dayKey: dayKey(now) }))
  return out
}

/** Writes the events that don't exist yet. Returns how many were new. Short writes, in batches (SQLite, two app processes). */
async function writeMissing(client: PrismaClient, events: NotificationEvent[]): Promise<number> {
  let added = 0
  for (let i = 0; i < events.length; i += 200) {
    const chunk = events.slice(i, i + 200)
    const have = new Set((await client.notification.findMany({ where: { dedupeKey: { in: chunk.map(e => e.dedupeKey) } }, select: { dedupeKey: true } })).map(n => n.dedupeKey))
    const missing = chunk.filter(e => !have.has(e.dedupeKey))
    if (missing.length) { await notify(client, missing); added += missing.length }
  }
  return added
}

export async function runNotificationSweep(client: PrismaClient, now: Date = new Date()): Promise<{ backfilled: number; scheduled: number }> {
  const since = new Date(now.getTime() - BACKFILL_HOURS * 3_600_000)
  const cust = { select: { id: true, agentId: true, firstName: true, lastName: true } } as const
  const [regParts, savings, collections, withdrawals, topUps, agents, customerRequests, refunds, refundShares, customerPhotos, agentUpgrades, monthlyAwards, monthlyWinners, agentPhotos] = await Promise.all([
    client.transaction.findMany({ where: { type: 'registration_savings', createdAt: { gte: since } }, select: { ref: true, amount: true } }),
    client.transaction.findMany({
      where: { type: 'saving', status: 'Done', createdAt: { gte: since }, planId: { not: null } },
      select: { ref: true, amount: true, feeTaken: true, method: true, note: true, createdAt: true, paidByAgentId: true, agent: { select: { name: true } }, plan: { select: { goal: true, source: true, customer: cust } } },
    }),
    client.earlyRedemption.findMany({
      where: { OR: [{ requestedAt: { gte: since } }, { agentApprovedAt: { gte: since } }, { decidedAt: { gte: since } }] },
      select: { id: true, ref: true, status: true, netPayout: true, requestedAt: true, agentApprovedAt: true, decidedAt: true, decidedBy: true, savingsPlan: { select: { customer: cust } } },
    }),
    client.agentWithdrawal.findMany({ where: { decidedAt: { gte: since } }, select: { id: true, agentId: true, amount: true, status: true, adminNote: true, decidedAt: true } }),
    client.transaction.findMany({ where: { type: 'wallet_funding', status: 'Done', createdAt: { gte: since } }, select: { ref: true, agentId: true, amount: true, createdAt: true } }),
    client.agent.findMany({ select: { id: true, agentId: true } }),
    client.customerRequest.findMany({ where: { decidedAt: { gte: since } }, select: { id: true, agentId: true, status: true, firstName: true, lastName: true, customerCode: true, decidedAt: true } }),
    client.transaction.findMany({
      where: { type: 'fee_refund', status: 'Done', createdAt: { gte: since }, planId: { not: null } },
      select: { ref: true, agentId: true, amount: true, note: true, createdAt: true, plan: { select: { goal: true, customer: cust } } },
    }),
    client.commissionLedger.findMany({ where: { source: 'fee_refund', party: 'agent', createdAt: { gte: since } }, select: { sourceRef: true, amount: true } }),
    client.customerPhotoRequest.findMany({ where: { decidedAt: { gte: since } }, select: { id: true, agentId: true, status: true, decidedAt: true, customer: { select: { firstName: true, lastName: true } } } }),
    client.agentUpgradeRequest.findMany({ where: { decidedAt: { gte: since } }, select: { id: true, agentId: true, status: true, decidedAt: true, createdAgentId: true, customer: { select: { firstName: true, lastName: true } } } }),
    client.agentMonthlyAward.findMany({ where: { createdAt: { gte: since } }, select: { id: true, agentId: true, amount: true, customersCounted: true, period: true, createdAt: true } }),
    client.monthlyWinner.findMany({ where: { generatedAt: { gte: since } }, select: { period: true, agentId: true, customersCounted: true, generatedAt: true } }),
    client.agentPhotoRequest.findMany({ where: { OR: [{ askedAt: { gte: since } }, { decidedAt: { gte: since } }] }, select: { id: true, agentId: true, status: true, askedAt: true, decidedAt: true } }),
  ])
  const shareOf = new Map(refundShares.map(r => [r.sourceRef, -r.amount]))
  const feeRefunds = refunds.flatMap(r => (r.plan ? [{ ...r, plan: r.plan, agentShare: shareOf.get(depositRefOf(r.note) ?? '') ?? 0 }] : []))
  const rows: SweepRows = {
    registrationParts: new Map(regParts.filter(r => r.ref.endsWith('-REG')).map(r => [r.ref.slice(0, -4), r.amount])),
    savings: savings.flatMap(s => (s.plan ? [{ ...s, plan: s.plan }] : [])),
    collections, withdrawals, topUps, customerRequests, feeRefunds, customerPhotos, agentUpgrades, monthlyAwards, monthlyWinners, agentPhotos,
  }
  let backfilled = await writeMissing(client, backfillEvents(rows, { since, agentCodes: new Map(agents.map(a => [a.id, a.agentId])) }))

  const open = await client.savingsPlan.findMany({
    where: { status: 'Active', maturityDate: { lte: new Date(now.getTime() + 7 * DAY), gte: new Date(now.getTime() - 30 * DAY) } },
    select: { id: true, goal: true, customerId: true, maturityDate: true, cadence: true, customer: { select: { agentId: true } } },
  })
  let scheduled = await writeMissing(client, scheduledEvents(open.map(p => ({ ...p, agentId: p.customer.agentId })), now))
  // Money left in ended plans: weekly reminders to the customer and a weekly list to the agent (src/lib/uncollected-reminders.ts).
  // Ajo: the last 48 h rebuilt (counted as backfill, so a gap shows in the audit) and today's due reminders.
  try {
    const ajo = await ajoSweepEvents(client, since, now)
    backfilled += await writeMissing(client, ajo.backfill)
    scheduled += await writeMissing(client, ajo.scheduled)
  } catch (err) {
    console.error('[notification-sweep] ajo notices failed', err instanceof Error ? err.message : 'unknown')
  }
  // Support chat: office replies notify once per burst; rebuild the last 48 h the same way.
  try {
    backfilled += await writeMissing(client, await supportSweepEvents(client, since))
  } catch (err) {
    console.error('[notification-sweep] support replies failed', err instanceof Error ? err.message : 'unknown')
  }
  // Its own failure must not stop the safety-net audit below.
  try {
    scheduled += (await runUncollectedReminders(client, now)).notices
  } catch (err) {
    console.error('[notification-sweep] uncollected reminders failed', err instanceof Error ? err.message : 'unknown')
  }

  if (backfilled > 0) {
    logAudit({
      action: 'notifications_backfilled', entity: 'Notification',
      details: `Nightly safety net added ${backfilled} in-app notification(s) that a live path had not written. Check the tripwire and the paths for the last ${BACKFILL_HOURS} hours.`,
      actorType: 'system', actorName: 'Notification safety net',
    })
  }
  return { backfilled, scheduled }
}
