import { money } from '@/lib/money'
import { pct } from '@/lib/commission-rates'
import { isFlexible } from '@/lib/flexible-savings'

/** The three Super Admin settings that decide every savings fee. All percent. */
export interface FeeRules {
  /** Daily plans: the agent's share of each cycle's one-day fee (the rest is the platform's). */
  dailyFirstAgentPct: number
  /** Weekly and monthly plans: the fee taken from each deposit. */
  periodicFeePct: number
  /** Weekly and monthly plans: the agent's share of that fee. */
  periodicAgentPct: number
}

export interface FeeSplit { fee: number; agent: number; platform: number }

const isDaily = (cadence: string | null) => !cadence || cadence === 'daily'
const NONE: FeeSplit = { fee: 0, agent: 0, platform: 0 }

// A daily plan's fee cycle is 31 days counted from the start of its term, not a calendar month (owner, Dec 2026): a
// 31-day plan pays one fee even when it runs from 8 Nov to 8 Dec; 62 days pay two, 365 days twelve (the last one short).
// Days are Lagos days (WAT, fixed UTC+1).
export const FEE_CYCLE_DAYS = 31
const DAY_MS = 86_400_000
const WAT_MS = 3_600_000
const lagosDay = (d: Date) => Math.floor((d.getTime() + WAT_MS) / DAY_MS)

/** When the plan's current term began: its end date less its length (a reopened plan's end moves; its start doesn't). */
export function termStart(plan: { maturityDate: Date; periodDays: number }): Date {
  return new Date(plan.maturityDate.getTime() - plan.periodDays * DAY_MS)
}

/** Which 31-day cycle of the term a day falls in: 0 for the first 31 days. Days before the term count backwards. */
export function feeCycleOf(day: Date, start: Date): number {
  return Math.floor((lagosDay(day) - lagosDay(start)) / FEE_CYCLE_DAYS)
}

/** How many different cycles these days fall in. A cycle with no saving is not counted, so it owes nothing. */
export function cyclesSavedIn(days: Date[], start: Date): number {
  return new Set(days.map(d => feeCycleOf(d, start))).size
}

/** How many cycles a plan of this many days has: 31 → 1, 62 → 2, 365 → 12. */
export function cyclesSpanned(days: number): number {
  return days > 0 ? Math.ceil(days / FEE_CYCLE_DAYS) : 0
}

function split(fee: number, agentPct: number): FeeSplit {
  const f = money(fee)
  const agent = pct(f, agentPct)
  return { fee: f, agent, platform: money(f - agent) }
}

/** Daily plans: one day's amount for every cycle saved in, less what has already been paid. Never negative. */
function dailyOwed(dailyAmount: number, cyclesSaved: number, feePaid: number): number {
  return Math.max(0, dailyAmount * cyclesSaved - feePaid)
}

/**
 * The fee on one deposit to an offline plan. Daily plans give one day's amount (dailyAmount) to the platform and agent
 * for every 31-day cycle the plan has a saving in (cyclesSaved, counting this deposit's cycle), taken from the next
 * saving(s) until it has been paid, so a cycle left unpaid earlier is caught up straight away (feePaid = what the plan's
 * savings already paid); weekly and monthly plans take a percentage of each deposit.
 */
export function depositFee(i: { cadence: string | null; dailyAmount: number; cyclesSaved: number; feePaid: number; deposit: number }, r: FeeRules): FeeSplit {
  // Flexible plans pay nothing per deposit; their charge is taken at collection (flexibleDeduction).
  if (isFlexible(i.cadence)) return { ...NONE }
  if (isDaily(i.cadence)) {
    return split(Math.min(i.deposit, dailyOwed(i.dailyAmount, i.cyclesSaved, i.feePaid)), r.dailyFirstAgentPct)
  }
  return split(pct(i.deposit, r.periodicFeePct), r.periodicAgentPct)
}

/**
 * What is still owed at collection: anything the deposits did not already pay. Never negative, never more than the balance.
 * Daily plans: one day's amount for every 31-day cycle with a saving, less what the savings already paid.
 */
export function settleUpFee(
  i: { cadence: string | null; dailyAmount: number; cyclesSaved: number; feePaid: number; balance: number; preGoLiveDeposits: number },
  r: FeeRules,
): FeeSplit {
  if (isFlexible(i.cadence)) return { ...NONE }
  if (isDaily(i.cadence)) {
    return split(Math.max(0, Math.min(dailyOwed(i.dailyAmount, i.cyclesSaved, i.feePaid), i.balance)), r.dailyFirstAgentPct)
  }
  const base = Math.max(0, Math.min(i.preGoLiveDeposits, i.balance))
  return split(pct(base, r.periodicFeePct), r.periodicAgentPct)
}

/**
 * The fee line on a new plan's preview: one day's amount for each 31-day cycle the plan has (daily, assuming they save
 * in every cycle) or a percentage of everything saved.
 */
export function planFeePreview(i: { cadence: string | null; amountPerPayment: number; totalSaved: number; periodicFeePct: number; cycles: number }): { kind: 'first-day' | 'percent' | 'flexible'; total: number } {
  if (isFlexible(i.cadence)) return { kind: 'flexible', total: 0 }
  if (isDaily(i.cadence)) return { kind: 'first-day', total: money(i.amountPerPayment * Math.max(1, i.cycles)) }
  return { kind: 'percent', total: pct(i.totalSaved, i.periodicFeePct) }
}

/** The one-line fee note shown while a plan is being set up. Before go-live it keeps today's wording. */
export function feeSentence(i: {
  live: boolean; cadence: string | null; amountPerPayment: number; periodicFeePct: number
  flexible?: { cashCommissionPct: number; penaltyPct: number; online: boolean }
}): string {
  // Flexible is new, so it has no "before go-live" wording.
  if (isFlexible(i.cadence) && i.flexible) {
    const f = i.flexible
    return f.online
      ? `No charge if you keep it to the end date. Stopping early costs ${f.penaltyPct}%.`
      : `${f.cashCommissionPct}% is taken when they redeem, plus ${f.penaltyPct}% if they stop before the end date.`
  }
  if (!i.live) return 'A platform fee is taken when they redeem.'
  if (isDaily(i.cadence)) {
    return `One day's savings (₦${money(i.amountPerPayment).toLocaleString('en-NG', { maximumFractionDigits: 2 })}) in every 31 days is the platform fee, taken from the first saving in each 31 days.`
  }
  return `A platform fee of ${i.periodicFeePct}% is taken from each deposit.`
}
