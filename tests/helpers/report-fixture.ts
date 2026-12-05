// Hand-built report rows for the builder tests: 2 agents, cash and online savers, one agent payment for an
// online saver, one unknown method, fees, redemptions in every state. No database.
import { rangeOf, previousRange, type Range } from '../../src/lib/reports/period'
import type { ReportRows, DepositRow, RedemptionRow, PlanInfo } from '../../src/lib/reports/rows'
import type { FundsFigure } from '../../src/lib/reports/funds'

const funds = (cash: number, online: number, source: FundsFigure['source'] = 'snapshot'): FundsFigure => ({
  cash, online, total: cash + online, source,
  byAgent: new Map([['a1', { cash: cash * 0.6, online: online * 0.5 }], ['a2', { cash: cash * 0.4, online: online * 0.5 }]]),
})
const at = (iso: string) => new Date(iso)

function dep(ref: string, iso: string, amount: number, o: Partial<DepositRow> = {}): DepositRow {
  return {
    ref, at: at(iso), amount, fee: 0, kind: 'cash', method: 'cash', agentId: 'a1', collectorId: 'a1',
    customerId: 'c1', customerName: 'Bisi Adeyemi', customerCode: 'CST-1', planLabel: 'Daily cash', ...o,
  }
}

function red(ref: string, o: Partial<RedemptionRow>): RedemptionRow {
  return {
    ref, requestedAt: at('2026-11-10T09:00:00Z'), decidedAt: at('2026-11-11T09:00:00Z'), group: 'paid', type: 'matured', kind: 'cash',
    gross: 1000, fee: 0, feeAgent: 0, interest: 0, paid: 1000, method: 'cash', agentId: 'a1', customerName: 'Bisi Adeyemi',
    customerCode: 'CST-1', approvedBy: 'AGT-1', ...o,
  }
}

function plan(id: string, o: Partial<PlanInfo>): PlanInfo {
  return {
    id, customerId: 'c1', agentId: 'a1', kind: 'cash', cadence: 'daily', label: 'Daily cash', balance: 1000, status: 'Active',
    startDate: at('2026-10-01T00:00:00Z'), maturityDate: at('2027-03-01T00:00:00Z'), lastDeposit: at('2026-11-29T09:00:00Z'),
    behindDays: 0, behind: false, ...o,
  }
}

/** November 2026 (or a day of it), with October as the previous period. */
export function fixture(range: Range = rangeOf('2026-11-01', '2026-11-30')): ReportRows {
  const deposits = [
    dep('D1', '2026-11-02T07:00:00Z', 2000),                                                   // a1 cash, Mon 2 Nov
    dep('D2', '2026-11-02T08:00:00Z', 1500, { fee: 1500 }),                                    // a1 cash, fee day
    dep('D3', '2026-11-02T09:00:00Z', 20000, { kind: 'online', method: 'transfer', agentId: 'a2', collectorId: 'a2', customerId: 'c3', customerName: 'Kunle Ade', customerCode: 'CST-3', planLabel: 'Flexible online' }),
    dep('D4', '2026-11-03T09:00:00Z', 5000, { kind: 'online', method: 'agentPaid', agentId: 'a2', collectorId: 'a1', customerId: 'c3', customerName: 'Kunle Ade', customerCode: 'CST-3', planLabel: 'Flexible online' }),
    dep('D5', '2026-11-03T10:00:00Z', 7000, { agentId: 'a2', collectorId: 'a2', customerId: 'c2', customerName: 'Ngozi Obi', customerCode: 'CST-2', planLabel: 'Weekly cash' }),
    dep('D6', '2026-11-16T10:00:00Z', 300, { method: 'other', fee: 10 }),
  ].filter((d) => d.at >= range.start && d.at < range.end)
  const prev = previousRange(range)
  return {
    range, prev,
    deposits,
    prevDeposits: [dep('P1', '2026-10-05T07:00:00Z', 30000), dep('P2', '2026-11-01T07:00:00Z', 1000)].filter((d) => d.at >= prev.start && d.at < prev.end),
    regFromSavings: [{ at: at('2026-11-02T08:00:00Z'), agentId: 'a1', kind: 'cash', amount: 0 }],
    registrationFees: [{ at: at('2026-11-03T10:00:00Z'), agentId: 'a2', kind: 'cash', amount: 500 }],
    prevRegistrationFees: [],
    redemptions: [
      red('R1', {}),
      red('R2', { type: 'early', kind: 'online', gross: 2000, fee: 100, feeAgent: 40, paid: 1900, interest: 50, method: 'transfer', agentId: 'a2', approvedBy: 'Super admin' }),
      red('R3', { group: 'waiting', decidedAt: null, gross: 800, paid: 800, requestedAt: at('2026-11-28T09:00:00Z') }),
      red('R4', { group: 'rejected', gross: 400, paid: 400 }),
      red('R0', { requestedAt: at('2026-10-10T09:00:00Z'), decidedAt: at('2026-10-11T09:00:00Z'), gross: 600, paid: 600 }),
    ],
    agents: [
      { id: 'a1', code: 'AGT-1', name: 'Funmi Bello', joined: at('2026-03-01T00:00:00Z'), location: 'Ikeja', walletBalance: 18750 },
      { id: 'a2', code: 'AGT-2', name: 'Adebayo Okafor', joined: at('2026-04-01T00:00:00Z'), location: 'Yaba', walletBalance: 5000 },
    ],
    savers: [
      { id: 'c1', code: 'CST-1', name: 'Bisi Adeyemi', kind: 'cash', agentId: 'a1', createdAt: at('2026-11-02T06:00:00Z'), registrationFeeOwed: 0 },
      { id: 'c2', code: 'CST-2', name: 'Ngozi Obi', kind: 'cash', agentId: 'a2', createdAt: at('2026-09-01T06:00:00Z'), registrationFeeOwed: 500 },
      { id: 'c3', code: 'CST-3', name: 'Kunle Ade', kind: 'online', agentId: 'a2', createdAt: at('2026-11-20T06:00:00Z'), registrationFeeOwed: 0 },
    ],
    plans: [
      plan('p1', {}),
      plan('p2', { customerId: 'c2', agentId: 'a2', cadence: 'weekly', label: 'Weekly cash', balance: 7000, behindDays: 12, behind: true, lastDeposit: at('2026-11-03T10:00:00Z') }),
      plan('p3', { customerId: 'c3', agentId: 'a2', kind: 'online', cadence: 'flexible', label: 'Flexible online', balance: 25000, startDate: at('2026-11-20T00:00:00Z') }),
      plan('p4', { status: 'Redeemed', balance: 0, maturityDate: at('2026-11-11T00:00:00Z') }),
    ],
    ledger: [
      { at: at('2026-11-02T08:00:00Z'), agentId: null, party: 'platform', source: 'daily_first', amount: 1200 },
      { at: at('2026-11-02T08:00:00Z'), agentId: 'a1', party: 'agent', source: 'daily_first', amount: 300 },
      { at: at('2026-11-11T09:00:00Z'), agentId: null, party: 'platform', source: 'redemption_fee', amount: 60 },
      { at: at('2026-11-11T09:00:00Z'), agentId: 'a2', party: 'agent', source: 'redemption_fee', amount: 40 },
      { at: at('2026-10-11T09:00:00Z'), agentId: null, party: 'platform', source: 'daily_first', amount: 900 },
    ],
    withdrawals: [{ at: at('2026-11-20T09:00:00Z'), agentId: 'a1', kind: 'cash', amount: 250 }],
    funds: { start: funds(10000, 5000), end: funds(16000, 25000, 'rebuilt'), prevStart: funds(9000, 4000) },
  }
}

/** The same shape with nothing in it. */
export function emptyFixture(range: Range = rangeOf('2026-11-29', '2026-11-29')): ReportRows {
  const f = fixture(range)
  return { ...f, deposits: [], prevDeposits: [], regFromSavings: [], registrationFees: [], redemptions: [], ledger: [], withdrawals: [], plans: [], savers: [] }
}
