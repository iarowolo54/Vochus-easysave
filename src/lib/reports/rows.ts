// The raw rows every report is built from. Pure types + small helpers: the builders never touch Prisma.
import type { DepositMethod, RedemptionGroup, SaverKind } from './classify'
import type { FundsFigure } from './funds'
import type { BonusOwed } from './bonus-owed'
import type { DayKey, Range } from './period'

export type DepositRow = {
  ref: string; at: Date; amount: number; fee: number; kind: SaverKind; method: DepositMethod
  agentId: string // the saver's agent: who the money is credited to in "By agent"
  collectorId: string // who recorded it (an agent paying for an online saver, or the saver's agent)
  customerId: string; customerName: string; customerCode: string; planLabel: string
}
export type MoneyRow = { at: Date; agentId: string; kind: SaverKind; amount: number }
export type RedemptionRow = {
  ref: string; requestedAt: Date; decidedAt: Date | null; group: RedemptionGroup | 'other'; type: 'matured' | 'early'; kind: SaverKind
  gross: number; fee: number; feeAgent: number; interest: number; paid: number; method: 'cash' | 'transfer'
  agentId: string; customerName: string; customerCode: string; approvedBy: string
}
export type AgentInfo = { id: string; code: string; name: string; joined: Date; location: string; walletBalance: number }
export type SaverInfo = { id: string; code: string; name: string; kind: SaverKind; agentId: string; createdAt: Date; registrationFeeOwed: number }
export type PlanInfo = {
  id: string; customerId: string; agentId: string; kind: SaverKind; cadence: string; label: string; balance: number; status: string
  startDate: Date; maturityDate: Date; lastDeposit: Date | null; behindDays: number; behind: boolean
}
export type LedgerRow = { at: Date; agentId: string | null; party: string; source: string; amount: number }

export type ReportRows = {
  range: Range
  prev: Range
  scopeAgentId?: string
  deposits: DepositRow[]
  prevDeposits: DepositRow[]
  regFromSavings: MoneyRow[] // registration fee taken out of a saving before it reached the plan
  registrationFees: MoneyRow[] // registration fees received (from the agent's wallet or from savings), in range
  prevRegistrationFees: MoneyRow[]
  redemptions: RedemptionRow[] // requested or decided from prev.start to range.end
  agents: AgentInfo[]
  savers: SaverInfo[]
  plans: PlanInfo[]
  ledger: LedgerRow[] // prev.start to range.end
  withdrawals: MoneyRow[] // approved agent withdrawals decided in range (kind unused)
  funds: { start: FundsFigure; end: FundsFigure; prevStart: FundsFigure }
  bonusOwed?: { start: BonusOwed; end: BonusOwed } // referral bonus money owed to customers (src/lib/reports/bonus-owed.ts)
}

export const DEPOSIT_FEE_SOURCES = ['daily_first', 'periodic_fee']
export const REDEMPTION_FEE_SOURCES = ['redemption_fee', 'settle_up']

export const inRange = (d: Date | null, r: Range) => !!d && d >= r.start && d < r.end

const DAY = 86_400_000
const GRACE_DAYS = 3
const PERIOD_DAYS: Record<string, number> = { daily: 1, weekly: 7, monthly: 31 }

/**
 * A saver is behind when their plan is running and nothing has come in for a whole period plus 3 days
 * (daily: 3+ days, weekly: 10+, monthly: 34+). Flexible and Ajo plans are never behind.
 */
export function behindDaysOf(plan: { cadence: string; status: string; startDate: Date; maturityDate: Date; lastDeposit: Date | null }, asOf: Date): { behindDays: number; behind: boolean } {
  const period = PERIOD_DAYS[plan.cadence]
  if (!period || plan.status !== 'Active' || plan.startDate > asOf || plan.maturityDate <= asOf) return { behindDays: 0, behind: false }
  const since = plan.lastDeposit ?? plan.startDate
  // Days past the date the next payment was due: daily = days since the last one; weekly/monthly = after the period.
  const behindDays = Math.max(0, Math.floor((asOf.getTime() - since.getTime()) / DAY) - (period === 1 ? 0 : period))
  return { behindDays, behind: behindDays >= GRACE_DAYS }
}

export function planLabel(cadence: string, kind: SaverKind): string {
  const c = cadence ? cadence[0].toUpperCase() + cadence.slice(1) : 'Plan'
  return `${c} ${kind}`
}

export const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)

export type { DayKey }
