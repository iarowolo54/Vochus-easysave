// Safeguard 4 of in-app notifications: the nightly safety net (run from /api/cron/daily).
//  1. Backfill: rebuilds, from the records, every notification the live paths should have written in the last 48 hours,
//     with the SAME catalogue calls and dedupe keys, and writes only the ones that are missing. It counts and logs
//     them, so a missed live path shows up instead of hiding.
//  2. Scheduled: the date-based notices (plan ending in 7 days, plan ended, the agent's "plans end this week").
// It never duplicates: every write is an upsert on dedupeKey that doesn't overwrite.
import type { PrismaClient } from '@prisma/client'
import { notifications as N, notify, reviewRecipient, type NotificationEvent } from '@/lib/notifications'
import { logAudit } from '@/lib/audit'
import { runUncollectedReminders } from '@/lib/uncollected-reminders'
import { ajoSweepEvents } from '@/lib/ajo-notices'
import { depositRefOf } from '@/lib/fee-refund'
import { supportSweepEvents } from '@/lib/support-chat'
import { agentDocLabel } from '@/lib/agent-documents'
import { LATE_ALLOWANCE_MS } from '@/lib/transfer-figure'
import { TRANSFER_METHOD } from '@/lib/transfer-intent'
import { INTENT_PENDING, REVIEW_ACTION } from '@/lib/payment-intent'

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
  withdrawalRequests?: { id: string; agentId: string; amount: number; requestedAt: Date }[]
  /** Payments sent to review, with when (from the review audit row). */
  reviewIntents?: { ref: string; actorType: string; agentId: string | null; customerId: string | null; amount: number; at: Date }[]
  failedAutoDebits?: { reference: string; customerId: string; planGoal: string; amount: number; paused: boolean; at: Date }[]
  approvedDocs?: { id: string; agentId: string; docType: string; uploadedAt: Date; approvedAt: Date; allApproved: boolean }[]
  /** The registration_savings part that cleared a customer's fee. */
  feesPaidOff?: { customer: Cust; createdAt: Date }[]
  /** Referral bonuses paid, and every later movement of a customer's referral bonus balance. */
  referralBonuses?: { id: string; referrerId: string; amount: number; createdAt: Date; referredFirstName: string }[]
  bonusEntries?: { ref: string; type: string; customerId: string; agentId: string | null; amount: number; createdAt: Date; planGoal: string | null; customerName: string }[]
  bonusWithdrawals?: { id: string; customerId: string; amount: number; status: string; adminNote: string | null; decidedAt: Date | null }[]
  /** Spin & Win prizes paid into a new customer's bonus balance. */
  spinPrizes?: { id: string; customerId: string; amount: number; claimedAt: Date }[]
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

  for (const w of rows.withdrawalRequests ?? []) {
    if (inWindow(w.requestedAt)) out.push(...at(N.withdrawalRequested({ id: w.id, agentId: w.agentId, amount: w.amount }), w.requestedAt))
  }
  for (const r of rows.reviewIntents ?? []) {
    const recipient = reviewRecipient(r)
    if (recipient && inWindow(r.at)) out.push(...at(N.transferInReview({ ref: r.ref, recipient, amount: r.amount }), r.at))
  }
  for (const a of rows.failedAutoDebits ?? []) {
    if (inWindow(a.at)) out.push(...at(N.autoDebitFailed({ reference: a.reference, customerId: a.customerId, planGoal: a.planGoal, amount: a.amount, paused: a.paused }), a.at))
  }
  for (const d of rows.approvedDocs ?? []) {
    if (inWindow(d.approvedAt)) out.push(...at(N.documentApproved({ docId: d.id, agentId: d.agentId, label: agentDocLabel(d.docType), uploadedAt: d.uploadedAt, allApproved: d.allApproved }), d.approvedAt))
  }
  for (const f of rows.feesPaidOff ?? []) {
    if (inWindow(f.createdAt)) out.push(...at(N.registrationFeePaid({ customerId: f.customer.id, agentId: f.customer.agentId, customerName: nameOf(f.customer) }), f.createdAt))
  }

  for (const p of rows.spinPrizes ?? []) {
    if (inWindow(p.claimedAt)) out.push(...at(N.spinPrizeWon({ playId: p.id, customerId: p.customerId, amount: p.amount }), p.claimedAt))
  }
  for (const b of rows.referralBonuses ?? []) {
    if (inWindow(b.createdAt)) out.push(...at(N.referralBonusEarned({ bonusId: b.id, referrerId: b.referrerId, referredFirstName: b.referredFirstName, amount: b.amount }), b.createdAt))
  }
  for (const e of rows.bonusEntries ?? []) {
    if (!inWindow(e.createdAt)) continue
    if (e.type === 'cash_payout' && e.agentId) out.push(...at(N.bonusPaidOut({ ref: e.ref, customerId: e.customerId, agentId: e.agentId, customerName: e.customerName, amount: e.amount }), e.createdAt))
  }
  for (const w of rows.bonusWithdrawals ?? []) {
    if (!inWindow(w.decidedAt)) continue
    if (w.status === 'Paid') out.push(...at(N.bonusWithdrawalPaid({ id: w.id, customerId: w.customerId, amount: w.amount }), w.decidedAt))
    if (w.status === 'Rejected') out.push(...at(N.bonusWithdrawalRejected({ id: w.id, customerId: w.customerId, amount: w.amount, reason: w.adminNote }), w.decidedAt))
  }

  for (const a of rows.monthlyAwards ?? []) {
    if (inWindow(a.createdAt)) out.push(...at(N.monthlyAwardPaid({ awardId: a.id, agentId: a.agentId, amount: a.amount, count: a.customersCounted, period: a.period }), a.createdAt))
  }
  for (const w of rows.monthlyWinners ?? []) {
    if (inWindow(w.generatedAt)) out.push(...at(N.agentOfTheMonth({ agentId: w.agentId, period: w.period, count: w.customersCounted }), w.generatedAt))
  }
  return out
}

/** Bank transfer requests that closed with no money: still Pending once the late-arrival allowance has passed, and
 *  closed within the backfill window (so the first run doesn't notify about old requests). */
export function transferNotReceivedEvents(
  intents: { ref: string; actorType: string; agentId: string | null; customerId: string | null; amount: number; expiresAt: Date | null }[],
  now: Date,
): NotificationEvent[] {
  const out: NotificationEvent[] = []
  for (const i of intents) {
    if (!i.expiresAt) continue
    const closed = i.expiresAt.getTime() + LATE_ALLOWANCE_MS
    if (closed > now.getTime() || closed < now.getTime() - BACKFILL_HOURS * 3_600_000) continue
    const recipient = reviewRecipient(i)
    if (recipient) out.push(...at(N.transferNotReceived({ ref: i.ref, recipient, amount: i.amount }), new Date(closed)))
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

/** Rows for the kinds added on 2026-12-04 (withdrawal requested, payment review, auto-debit failed, documents, fee paid off). */
async function gapRows(client: PrismaClient, since: Date): Promise<Partial<SweepRows>> {
  const cust = { select: { id: true, agentId: true, firstName: true, lastName: true } } as const
  const [withdrawalRequests, reviewAudits, failed, docs, feeParts] = await Promise.all([
    client.agentWithdrawal.findMany({ where: { requestedAt: { gte: since } }, select: { id: true, agentId: true, amount: true, requestedAt: true } }),
    client.auditLog.findMany({ where: { action: REVIEW_ACTION, entity: 'PaymentIntent', createdAt: { gte: since } }, select: { entityId: true, createdAt: true } }),
    client.autoDebitAttempt.findMany({ where: { status: 'failed', updatedAt: { gte: since } }, select: { reference: true, mandateId: true, savingsPlanId: true, creditAmount: true, updatedAt: true } }),
    client.agentDocument.findMany({ where: { docApprovalStatus: 'approved', docApprovedAt: { gte: since } }, select: { id: true, agentId: true, docType: true, uploadedAt: true, docApprovedAt: true } }),
    client.transaction.findMany({ where: { type: 'registration_savings', note: 'Registration fee fully paid', createdAt: { gte: since } }, select: { customerId: true, createdAt: true } }),
  ])
  const intentIds = reviewAudits.flatMap(a => (a.entityId ? [a.entityId] : []))
  const [intents, plans, mandates, agentDocs, customers] = await Promise.all([
    intentIds.length ? client.paymentIntent.findMany({ where: { id: { in: intentIds } }, select: { id: true, ref: true, actorType: true, agentId: true, customerId: true, amount: true } }) : [],
    failed.length ? client.savingsPlan.findMany({ where: { id: { in: [...new Set(failed.map(f => f.savingsPlanId))] } }, select: { id: true, goal: true, customerId: true } }) : [],
    failed.length ? client.autoDebitMandate.findMany({ where: { id: { in: [...new Set(failed.map(f => f.mandateId))] } }, select: { id: true, status: true } }) : [],
    docs.length ? client.agentDocument.findMany({ where: { agentId: { in: [...new Set(docs.map(d => d.agentId))] } }, select: { agentId: true, docApprovalStatus: true } }) : [],
    feeParts.length ? client.customer.findMany({ where: { id: { in: feeParts.flatMap(f => (f.customerId ? [f.customerId] : [])) } }, ...cust }) : [],
  ])
  const auditAt = new Map(reviewAudits.map(a => [a.entityId, a.createdAt]))
  const planBy = new Map(plans.map(p => [p.id, p]))
  const pausedBy = new Map(mandates.map(m => [m.id, m.status === 'paused']))
  const notApproved = new Set(agentDocs.filter(d => d.docApprovalStatus !== 'approved').map(d => d.agentId))
  const custBy = new Map(customers.map(c => [c.id, c]))
  return {
    withdrawalRequests,
    reviewIntents: intents.flatMap(i => { const when = auditAt.get(i.id); return when ? [{ ...i, at: when }] : [] }),
    failedAutoDebits: failed.flatMap(f => {
      const p = planBy.get(f.savingsPlanId)
      return p ? [{ reference: f.reference, customerId: p.customerId, planGoal: p.goal, amount: f.creditAmount, paused: pausedBy.get(f.mandateId) ?? false, at: f.updatedAt }] : []
    }),
    approvedDocs: docs.flatMap(d => (d.docApprovedAt ? [{ id: d.id, agentId: d.agentId, docType: d.docType, uploadedAt: d.uploadedAt, approvedAt: d.docApprovedAt, allApproved: !notApproved.has(d.agentId) }] : [])),
    feesPaidOff: feeParts.flatMap(f => { const c = f.customerId ? custBy.get(f.customerId) : undefined; return c ? [{ customer: c, createdAt: f.createdAt }] : [] }),
    ...(await referralRows(client, since)),
  }
}

async function referralRows(client: PrismaClient, since: Date): Promise<Pick<SweepRows, 'referralBonuses' | 'bonusEntries' | 'bonusWithdrawals' | 'spinPrizes'>> {
  const [bonuses, entries, withdrawals, spins] = await Promise.all([
    client.referralBonus.findMany({ where: { createdAt: { gte: since } }, select: { id: true, referrerId: true, amount: true, createdAt: true, referred: { select: { firstName: true } } } }),
    client.customerWalletEntry.findMany({
      where: { type: 'cash_payout', createdAt: { gte: since } },
      select: { ref: true, type: true, customerId: true, agentId: true, amount: true, createdAt: true, planId: true, customer: { select: { firstName: true, lastName: true } } },
    }),
    client.bonusWithdrawal.findMany({ where: { decidedAt: { gte: since } }, select: { id: true, customerId: true, amount: true, status: true, adminNote: true, decidedAt: true } }),
    client.spinPlay.findMany({ where: { status: 'Claimed', claimedAt: { gte: since } }, select: { id: true, customerId: true, amount: true, claimedAt: true } }),
  ])
  const planIds = [...new Set(entries.flatMap(e => (e.planId ? [e.planId] : [])))]
  const plans = planIds.length ? await client.savingsPlan.findMany({ where: { id: { in: planIds } }, select: { id: true, goal: true } }) : []
  const goalOf = new Map(plans.map(p => [p.id, p.goal]))
  return {
    referralBonuses: bonuses.map(b => ({ id: b.id, referrerId: b.referrerId, amount: b.amount, createdAt: b.createdAt, referredFirstName: b.referred.firstName })),
    bonusEntries: entries.map(e => ({
      ref: e.ref, type: e.type, customerId: e.customerId, agentId: e.agentId, amount: e.amount, createdAt: e.createdAt,
      planGoal: e.planId ? goalOf.get(e.planId) ?? null : null, customerName: `${e.customer.firstName} ${e.customer.lastName}`,
    })),
    bonusWithdrawals: withdrawals,
    spinPrizes: spins.flatMap(p => (p.customerId && p.claimedAt ? [{ id: p.id, customerId: p.customerId, amount: p.amount, claimedAt: p.claimedAt }] : [])),
  }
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
  try {
    Object.assign(rows, await gapRows(client, since))
  } catch (err) {
    console.error('[notification-sweep] new-kind rows failed', err instanceof Error ? err.message : 'unknown')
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
  // Bank transfer requests that ran out with no money (time-based, so no live path writes this).
  try {
    const open = await client.paymentIntent.findMany({
      where: {
        method: TRANSFER_METHOD, status: INTENT_PENDING, NOT: { ref: { startsWith: 'VCHS-MAN-' } },
        expiresAt: { gte: new Date(since.getTime() - LATE_ALLOWANCE_MS), lte: new Date(now.getTime() - LATE_ALLOWANCE_MS) },
      },
      select: { ref: true, actorType: true, agentId: true, customerId: true, amount: true, expiresAt: true },
    })
    scheduled += await writeMissing(client, transferNotReceivedEvents(open, now))
  } catch (err) {
    console.error('[notification-sweep] transfer not received failed', err instanceof Error ? err.message : 'unknown')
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
