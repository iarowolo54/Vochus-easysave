import type { Prisma, PrismaClient } from '@prisma/client'
import { getOnlineRedeemFee, isEarlyRedemption, onlineFeeOn } from '@/lib/online-redeem-fee'
import { ajoPlanFee } from '@/lib/ajo-fee'
import { cashEarlyFeeOn, getCashEarlyFee } from '@/lib/cash-early-fee'
import { money } from '@/lib/money'
import { feeRulesOf, getCommissionRates, pct, type CommissionRates } from '@/lib/commission-rates'
import { cyclesSavedIn, depositFee, settleUpFee, termStart } from '@/lib/savings-fee'
import { flexibleDeduction, getFlexibleSettings, isFlexible } from '@/lib/flexible-savings'

export const GO_LIVE_KEY = 'commissionGoLive'

export type LedgerClient = Prisma.TransactionClient
export type LedgerSource = 'daily_first' | 'periodic_fee' | 'settle_up' | 'loan' | 'repayment' | 'redemption_fee' | 'fee_refund'

export interface LedgerEntry {
  party: 'agent' | 'platform'
  agentId: string | null
  source: LedgerSource
  sourceRef: string
  customerId: string | null
  base: number
  ratePct: number
  amount: number
}

/** The date the new savings model starts, or null while it is off. Read per request, never cached. */
export async function getGoLive(client: Pick<PrismaClient, 'platformSetting'>): Promise<Date | null> {
  const s = await client.platformSetting.findUnique({ where: { key: GO_LIVE_KEY } })
  if (!s) return null
  const d = new Date(s.value)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function isNewModelLive(client: Pick<PrismaClient, 'platformSetting'>, at: Date): Promise<boolean> {
  const live = await getGoLive(client)
  return live !== null && at.getTime() >= live.getTime()
}

/** Writes one ledger row. Returns false (and writes nothing) for a zero amount or a row that already exists. */
export async function recordCommission(tx: LedgerClient, e: LedgerEntry): Promise<boolean> {
  const amount = money(e.amount)
  if (amount <= 0) return false
  const key = { source_sourceRef_party: { source: e.source, sourceRef: e.sourceRef, party: e.party } }
  if (await tx.commissionLedger.findUnique({ where: key })) return false
  await tx.commissionLedger.create({ data: { ...e, amount } })
  return true
}

/** Adds to the platform's Revenue wallet. */
/**
 * Writes one NEGATIVE ledger row: a share given back (a refunded fee). Keyed like any row, so the same reversal can't be
 * written twice. Returns false for a zero amount or a row that already exists.
 */
export async function recordReversal(tx: LedgerClient, e: LedgerEntry & { createdAt?: Date }): Promise<boolean> {
  const amount = money(e.amount)
  if (amount <= 0) return false
  const key = { source_sourceRef_party: { source: e.source, sourceRef: e.sourceRef, party: e.party } }
  if (await tx.commissionLedger.findUnique({ where: key })) return false
  await tx.commissionLedger.create({ data: { ...e, amount: -amount } })
  return true
}

/**
 * When this plan was last redeemed (paid out), or null. Savings before it were settled at that redemption, so a reopened
 * plan's monthly fee counts only savings after it.
 */
async function lastRedeemedAt(client: Pick<PrismaClient, 'earlyRedemption'>, planId: string): Promise<Date | null> {
  const r = await client.earlyRedemption.findFirst({
    where: { savingsPlanId: planId, status: 'Approved' },
    orderBy: { requestedAt: 'desc' },
    select: { requestedAt: true, decidedAt: true },
  })
  return r ? (r.decidedAt ?? r.requestedAt) : null
}

/** A daily plan's savings since its last redemption: the days they are for and the fee each already paid. */
async function dailySavingsSinceRedeemed(client: Pick<PrismaClient, 'earlyRedemption' | 'transaction'>, planId: string): Promise<{ createdAt: Date; feeTaken: number }[]> {
  const since = await lastRedeemedAt(client, planId)
  return client.transaction.findMany({
    where: { planId, type: 'saving', status: 'Done', ...(since ? { createdAt: { gte: since } } : {}) },
    select: { createdAt: true, feeTaken: true },
  })
}

const sumFees = (rows: { feeTaken: number }[]) => rows.reduce((t, r) => t + r.feeTaken, 0)

/**
 * A daily plan's fee actually kept since its last redemption: what its savings took, less any fee the office refunded
 * (a refund leaves the saving's feeTaken as history, so without this a refunded cycle would count as paid and the next
 * cycle's fee would be skipped).
 */
async function dailyFeeKept(client: Pick<PrismaClient, 'earlyRedemption' | 'transaction'>, planId: string, savings: { feeTaken: number }[]): Promise<number> {
  const since = await lastRedeemedAt(client, planId)
  // notify: none — a read: adds up past fee refunds to work out the fee kept; nothing is written
  const refunds = await client.transaction.aggregate({
    where: { planId, type: 'fee_refund', status: 'Done', ...(since ? { createdAt: { gte: since } } : {}) },
    _sum: { amount: true },
  })
  return Math.max(0, money(sumFees(savings) - (refunds._sum.amount ?? 0)))
}

async function creditRevenue(tx: LedgerClient, amount: number): Promise<void> {
  await tx.platformWallet.upsert({ where: { type: 'Revenue' }, update: { balance: { increment: amount } }, create: { type: 'Revenue', balance: amount } })
}

/**
 * Takes the platform fee out of one deposit to an offline plan, inside the deposit's own transaction, and pays the agent
 * their share at once. Returns the fee taken; the caller credits the plan balance with the deposit minus that fee.
 * Nothing happens before go-live, on online (self) plans, or for a deposit already processed.
 * `day` is the day the saving is for (the date it is stamped with): a daily plan's fee is one day per calendar month saved in.
 * Call it before creating the deposit's own transaction row.
 */
export async function depositFeeOps(
  tx: LedgerClient,
  i: { planId: string; agentId: string | null; customerId: string; amount: number; ref: string; day: Date },
): Promise<number> {
  // Judged by when the deposit is recorded, not the date the agent chose: a catch-up for an earlier day still pays its fee now.
  if (!(await isNewModelLive(tx, new Date()))) return 0
  const plan = await tx.savingsPlan.findUnique({ where: { id: i.planId }, select: { cadence: true, dailyAmount: true, source: true, feeCollected: true, maturityDate: true, periodDays: true } })
  if (!plan || plan.source === 'self') return 0
  const rates = await getCommissionRates(tx)
  const daily = !plan.cadence || plan.cadence === 'daily'
  // A daily plan pays one day's amount for every 31-day cycle of its term it has a saving in (this one included), since
  // any redemption; any cycle still unpaid is taken from this saving.
  let cyclesSaved = 0
  let feePaid = 0
  if (daily) {
    const savings = await dailySavingsSinceRedeemed(tx, i.planId)
    cyclesSaved = cyclesSavedIn([...savings.map(s => s.createdAt), i.day], termStart(plan))
    feePaid = await dailyFeeKept(tx, i.planId, savings)
  }
  const split = depositFee({ cadence: plan.cadence, dailyAmount: plan.dailyAmount, cyclesSaved, feePaid, deposit: i.amount }, feeRulesOf(rates))
  if (split.fee <= 0) return 0
  const source: LedgerSource = daily ? 'daily_first' : 'periodic_fee'
  const agentPct = daily ? rates.dailyFirstAgentPct : rates.periodicAgentPct
  const agentShare = i.agentId ? split.agent : 0
  const platformShare = money(split.fee - agentShare)
  const done = await tx.commissionLedger.findUnique({ where: { source_sourceRef_party: { source, sourceRef: i.ref, party: 'platform' } } })
    ?? (i.agentId ? await tx.commissionLedger.findUnique({ where: { source_sourceRef_party: { source, sourceRef: i.ref, party: 'agent' } } }) : null)
  if (done) return 0
  // Only one writer may move feeCollected from the value this fee was worked out against.
  const moved = await tx.savingsPlan.updateMany({ where: { id: i.planId, feeCollected: plan.feeCollected }, data: { feeCollected: { increment: split.fee } } })
  if (moved.count !== 1) throw new Error('FEE_STATE_CHANGED')
  if (agentShare > 0 && i.agentId) {
    await tx.agent.update({ where: { id: i.agentId }, data: { commissionBalance: { increment: agentShare } } })
    await recordCommission(tx, { party: 'agent', agentId: i.agentId, source, sourceRef: i.ref, customerId: i.customerId, base: money(i.amount), ratePct: agentPct, amount: agentShare })
  }
  if (platformShare > 0) {
    await creditRevenue(tx, platformShare)
    await recordCommission(tx, { party: 'platform', agentId: null, source, sourceRef: i.ref, customerId: i.customerId, base: money(i.amount), ratePct: money(100 - (i.agentId ? agentPct : 0)), amount: platformShare })
  }
  return split.fee
}

/**
 * What a collection request owes in fee, worked out at request time and stored on it. Before go-live: the old rule (v1).
 * After: only what the deposits did not already pay (v2), split with the agent's part stored so a later rate edit cannot change it.
 */
export async function collectionFee(
  client: Pick<PrismaClient, 'platformSetting' | 'transaction' | 'ajoPayout' | 'earlyRedemption'>,
  plan: { id: string; cadence: string | null; dailyAmount: number; source: string | null; maturityDate?: Date; periodDays?: number },
  balance: number,
  at: Date,
): Promise<{ feeRule: 'v1' } | { feeRule: 'v2'; penalty: number; feeAgent: number }> {
  // An Ajo pot pays the Platform Fee at its group's locked rate; a refund plan pays nothing.
  if (plan.cadence === 'ajo') {
    const f = await ajoPlanFee(client, plan.id, balance)
    return { feeRule: 'v2', penalty: f.fee, feeAgent: f.agent }
  }
  // Online savers pay the Platform Fee when they redeem: on the amount saved, whatever the plan type or go-live date.
  const online = plan.source === 'self' && plan.maturityDate
    ? onlineFeeOn(balance, await getOnlineRedeemFee(client), isEarlyRedemption({ cadence: plan.cadence, maturityDate: plan.maturityDate }, at))
    : { fee: 0, agent: 0 }
  // Flexible plans: commission (cash) and, before the end date, a penalty (cash and online). New plan type, so no v1 rule.
  if (isFlexible(plan.cadence)) {
    if (!plan.maturityDate) throw new Error('collectionFee: flexible plan needs maturityDate')
    const d = flexibleDeduction({ source: plan.source, balance, maturityDate: plan.maturityDate, at }, await getFlexibleSettings(client))
    const penalty = money(Math.min(Math.max(0, balance), d.deduction + online.fee))
    return { feeRule: 'v2', penalty, feeAgent: money(Math.min(penalty, d.feeAgent + online.agent)) }
  }
  if (plan.source === 'self') return { feeRule: 'v2', penalty: online.fee, feeAgent: online.agent }
  const goLive = await getGoLive(client)
  if (!goLive || at.getTime() < goLive.getTime()) return { feeRule: 'v1' }
  const sum = await client.transaction.aggregate({ where: { planId: plan.id, type: 'saving', feeTaken: 0, createdAt: { lt: goLive } }, _sum: { amount: true } })
  // Daily plans owe one day for every 31-day cycle they saved in since the last redemption, less what was already paid.
  let cyclesSaved = 0
  let feePaid = 0
  if (!plan.cadence || plan.cadence === 'daily') {
    const savings = await dailySavingsSinceRedeemed(client, plan.id)
    if (!plan.maturityDate || !plan.periodDays) throw new Error('collectionFee: daily plan needs maturityDate and periodDays')
    cyclesSaved = cyclesSavedIn(savings.map(s => s.createdAt), termStart({ maturityDate: plan.maturityDate, periodDays: plan.periodDays }))
    feePaid = await dailyFeeKept(client, plan.id, savings)
  }
  const rates = await getCommissionRates(client)
  const out = settleUpFee({ cadence: plan.cadence, dailyAmount: plan.dailyAmount, cyclesSaved, feePaid, balance, preGoLiveDeposits: sum._sum.amount ?? 0 }, feeRulesOf(rates))
  // Redeeming before the plan's end adds the cash early redemption fee on top, with the agent's share of it.
  const early = plan.maturityDate
    ? cashEarlyFeeOn({ cadence: plan.cadence, source: plan.source, maturityDate: plan.maturityDate }, balance, await getCashEarlyFee(client), at)
    : { fee: 0, agent: 0 }
  const penalty = money(Math.min(Math.max(0, balance), out.fee + early.fee))
  return { feeRule: 'v2', penalty, feeAgent: money(Math.min(penalty, out.agent + early.agent)) }
}

/**
 * Records and returns what a completed collection credits, inside the completion transaction. The caller applies the amounts
 * to the agent's commission balance and the Revenue wallet. A v1 record (requested before go-live) keeps the old 3/5, 2/5 split.
 */
export async function completionCredits(
  tx: LedgerClient,
  rec: { ref: string; savingsPlanId: string; balance: number; penalty: number; feeRule: string; feeAgent: number },
  agentId: string,
  customerId: string | null,
): Promise<{ agentCredit: number; platformCredit: number }> {
  const v2 = rec.feeRule === 'v2'
  const agentCredit = v2 ? money(rec.feeAgent) : money(rec.penalty * (3 / 5))
  const platformCredit = money(rec.penalty - agentCredit)
  const source: LedgerSource = v2 ? 'settle_up' : 'redemption_fee'
  await recordCommission(tx, { party: 'agent', agentId, source, sourceRef: rec.ref, customerId, base: money(rec.penalty), ratePct: rec.penalty > 0 ? money((agentCredit / rec.penalty) * 100) : 0, amount: agentCredit })
  await recordCommission(tx, { party: 'platform', agentId: null, source, sourceRef: rec.ref, customerId, base: money(rec.balance), ratePct: rec.balance > 0 ? Math.round((rec.penalty / rec.balance) * 10000) / 100 : 0, amount: platformCredit })
  return { agentCredit, platformCredit }
}

/** What a disbursed loan earns: the agent on the principal, the platform on the interest. */
export function loanCommissionAmounts(rates: CommissionRates, principal: number, interest: number): { agent: number; platform: number } {
  return { agent: pct(principal, rates.agentLoan), platform: pct(interest, rates.platformLoan) }
}

export function repaymentCommissionAmount(rates: CommissionRates, amount: number): number {
  return pct(amount, rates.agentRepay)
}

/** What the plan screens need to describe the fee: whether the new model is on, and the weekly/monthly percentage. */
export function buildPlanFees(live: boolean, rates: CommissionRates): { live: boolean; periodicFeePct: number } {
  return { live, periodicFeePct: rates.periodicFeePct }
}

/**
 * The platform's part (2/5) of collection fees approved before the ledger existed. A collection that already has a ledger row
 * is skipped, so nothing is counted twice.
 */
export function legacyPlatformShare(rows: { ref: string; penalty: number }[], covered: Set<string>): number {
  return money(rows.filter(r => r.penalty > 0 && !covered.has(r.ref)).reduce((t, r) => t + r.penalty * (2 / 5), 0))
}
