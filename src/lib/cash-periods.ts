// Weekly and monthly CASH plans are paid by the week or month, not by the day (owner's rule, Nov 2026).
// A period counts as paid only once its full amount is in. The customer may hand over part of it, and
// the rest stays owed ("₦285.70 left") until the agent tops it up. Every naira is recorded the day it's
// handed over, and a period can never take more than its amount.
//
// Periods run from the plan's start in blocks of 7 (weekly) or 30 (monthly) days, in Africa/Lagos days.
// A plan whose length isn't a whole number of periods (a 365-day monthly plan) ends with a short
// period, charged for its days only, so the periods add up to the plan's own total.
//
// Pure and client-safe: the agent's screen and the server work out the same periods.

export type CashPeriodState = 'paid' | 'part' | 'due' | 'missed' | 'upcoming'

export type CashPeriod = {
  key: string      // YYYY-MM-DD, the period's first day
  lastKey: string  // YYYY-MM-DD, its last day
  index: number    // 1-based
  price: number    // the full amount for this period
  paid: number     // what has been recorded in it (before any fee)
  left: number     // price - paid, never below 0
  state: CashPeriodState
}

type PeriodPlan = { source?: string | null; cadence?: string | null }
type BuildPlan = { startDate: Date | string; periodDays: number; dailyAmount: number; cadence?: string | null }
type Deposit = { createdAt: Date | string; amount: number }

const PERIOD_DAYS: Record<string, number> = { weekly: 7, monthly: 30 }

/** Same rounding as money() in wallet-guard, kept here so this module stays client-safe. */
const kobo = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** A cash (agent-run) weekly or monthly plan: the plans paid by the period. */
export function isCashPeriodPlan(plan: PeriodPlan | null | undefined): boolean {
  return !!plan && plan.source !== 'self' && (plan.cadence === 'weekly' || plan.cadence === 'monthly')
}

export function periodLength(cadence?: string | null): number {
  return PERIOD_DAYS[cadence ?? ''] ?? 1
}

export function periodUnit(cadence?: string | null): 'week' | 'month' {
  return cadence === 'monthly' ? 'month' : 'week'
}

/** YYYY-MM-DD in Africa/Lagos (a fixed UTC+1) whatever the process or phone timezone. */
export function lagosKey(d: Date | string): string {
  return new Date(new Date(d).getTime() + 3_600_000).toISOString().slice(0, 10)
}

function plusDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** The plan's periods with what each has had paid into it. `today` is a Lagos YYYY-MM-DD. */
export function cashPeriods(plan: BuildPlan, deposits: Deposit[], today: string): CashPeriod[] {
  const len = periodLength(plan.cadence)
  const startKey = lagosKey(plan.startDate)
  const count = Math.ceil(plan.periodDays / len)
  const periods: CashPeriod[] = []
  for (let i = 0; i < count; i++) {
    const key = plusDays(startKey, i * len)
    const days = Math.min(len, plan.periodDays - i * len)
    const lastKey = plusDays(key, days - 1)
    const price = kobo(plan.dailyAmount * days)
    periods.push({ key, lastKey, index: i + 1, price, paid: 0, left: price, state: 'upcoming' })
  }
  for (const d of deposits) {
    const k = lagosKey(d.createdAt)
    const p = periods.find(x => x.key <= k && k <= x.lastKey)
    if (p) p.paid = kobo(p.paid + d.amount)
  }
  for (const p of periods) {
    p.left = Math.max(0, kobo(p.price - p.paid))
    p.state = p.left === 0 ? 'paid'
      : p.paid > 0 ? 'part'
      : p.lastKey < today ? 'missed'
      : p.key <= today ? 'due'
      : 'upcoming'
  }
  return periods
}

/** The period holding a Lagos day, or undefined when the day is outside the plan. */
export function periodFor(periods: CashPeriod[], key: string): CashPeriod | undefined {
  return periods.find(p => p.key <= key && key <= p.lastKey)
}

/**
 * When a payment for this period is stamped. The current period is stamped now, so the agent's day totals
 * stay true. A past period is stamped on its last day and a future one on its first, at noon in Lagos.
 */
export function stampFor(period: Pick<CashPeriod, 'key' | 'lastKey'>, now: Date): Date {
  const today = lagosKey(now)
  if (period.key <= today && today <= period.lastKey) return now
  const day = period.lastKey < today ? period.lastKey : period.key
  return new Date(`${day}T12:00:00+01:00`)
}

/** Why a payment of `amount` into this period is refused, or null when it may go ahead. */
export function periodPaymentError(period: CashPeriod | undefined, amount: number, cadence?: string | null): string | null {
  const unit = periodUnit(cadence)
  if (!period) return 'That day isn’t part of this plan.'
  if (period.left === 0) return `This ${unit} is already paid in full.`
  if (kobo(amount) > period.left) {
    return `This ${unit} has ₦${period.left.toLocaleString('en-NG', { maximumFractionDigits: 2 })} left. Record up to that, or use Bulk Savings to pay ahead.`
  }
  return null
}

type CardSlot = { key: string; state: 'saved' | 'missed' | 'today' | 'upcoming' }

/**
 * The customer's savings card for a cash weekly or monthly plan. A day or week shows as saved only inside a
 * period paid in full; anywhere else it goes by the calendar, so a part-paid week isn't shown as done and a
 * month paid in one go shows every one of its days as saved. `weekly` slots are whole weeks; otherwise days.
 */
export function cashCardSlots<T extends CardSlot>(slots: T[], periods: CashPeriod[], today: string, weekly: boolean): T[] {
  return slots.map(s => {
    const p = periodFor(periods, s.key)
    if (!p) return s
    if (p.state === 'paid') return { ...s, state: 'saved' }
    const last = weekly ? p.lastKey : s.key
    return { ...s, state: last < today ? 'missed' : s.key <= today ? 'today' : 'upcoming' }
  })
}
