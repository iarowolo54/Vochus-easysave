// The only place reports read the database: a fixed number of queries for any period, never one per agent or saver.
// Loads every agent's rows even for a one-agent report, so that report can show the agent's rank; builders filter.
// Never selects photos, documents or redemption codes.
import type { PrismaClient } from '@prisma/client'
import { money } from '@/lib/money'
import { DEPOSIT_TYPES, REGISTRATION_FEE_TYPE, depositMethod, redemptionGroup, saverKind } from './classify'
import { fundsAtEndOf } from './funds'
import { loadBonusOwed } from './bonus-owed'
import { addDays, previousRange, type Range } from './period'
import { behindDaysOf, planLabel, type MoneyRow, type ReportRows } from './rows'

export async function loadReportRows(db: PrismaClient, range: Range, agentId?: string, now: Date = new Date()): Promise<ReportRows> {
  const prev = previousRange(range)
  const window = { gte: prev.start, lt: range.end }
  const asOf = range.end < now ? range.end : now

  const [agents, customers, plans, lastSaved, txns, redemptions, ledger, withdrawals, fundsStart, fundsEnd, fundsPrevStart] = await Promise.all([
    db.agent.findMany({ select: { id: true, agentId: true, name: true, createdAt: true, location: true, walletBalance: true }, orderBy: { agentId: 'asc' } }),
    db.customer.findMany({ select: { id: true, customerId: true, firstName: true, lastName: true, type: true, agentId: true, createdAt: true, registrationFeeOwed: true } }),
    db.savingsPlan.findMany({
      where: { cadence: { not: 'ajo' } },
      select: { id: true, customerId: true, cadence: true, balance: true, status: true, startDate: true, maturityDate: true },
    }),
    db.transaction.groupBy({ by: ['planId'], where: { type: { in: [...DEPOSIT_TYPES] }, status: 'Done', planId: { not: null }, createdAt: { lt: asOf } }, _max: { createdAt: true } }),
    db.transaction.findMany({
      where: { status: 'Done', createdAt: window, type: { in: [...DEPOSIT_TYPES, REGISTRATION_FEE_TYPE, 'registration_savings'] } },
      select: { ref: true, type: true, createdAt: true, amount: true, feeTaken: true, method: true, paidByAgentId: true, agentId: true, customerId: true, plan: { select: { cadence: true } } },
    }),
    db.earlyRedemption.findMany({
      where: { OR: [{ requestedAt: window }, { decidedAt: window }] },
      select: {
        ref: true, type: true, status: true, balance: true, penalty: true, feeAgent: true, interestAmount: true, netPayout: true, payoutMethod: true,
        requestedAt: true, decidedAt: true, decidedBy: true, agentApprovedBy: true,
        savingsPlan: { select: { customerId: true } },
      },
    }),
    db.commissionLedger.findMany({ where: { createdAt: window }, select: { createdAt: true, agentId: true, party: true, source: true, amount: true } }),
    db.agentWithdrawal.findMany({ where: { status: 'Approved', decidedAt: { gte: range.start, lt: range.end } }, select: { agentId: true, amount: true, decidedAt: true } }),
    fundsAtEndOf(db, addDays(range.from, -1), now),
    fundsAtEndOf(db, range.to, now),
    fundsAtEndOf(db, addDays(prev.from, -1), now),
  ])

  const cust = new Map(customers.map((c) => [c.id, c]))
  const bonusOwed = await loadBonusOwed(db, range.start, range.end, new Map(customers.map((c) => [c.id, c.agentId])))
  const last = new Map(lastSaved.map((g) => [g.planId, g._max.createdAt]))
  const name = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`.trim()

  const deposits: ReportRows['deposits'] = []
  const regFromSavings: MoneyRow[] = []
  const registrationFees: MoneyRow[] = []
  for (const t of txns) {
    const c = t.customerId ? cust.get(t.customerId) : undefined
    const kind = saverKind(c?.type ?? null)
    const owner = c?.agentId ?? t.agentId
    if (t.type === 'registration_savings') { regFromSavings.push({ at: t.createdAt, agentId: owner, kind, amount: t.amount }); continue }
    if (t.type === REGISTRATION_FEE_TYPE) { registrationFees.push({ at: t.createdAt, agentId: owner, kind, amount: t.amount }); continue }
    if (!c || t.plan?.cadence === 'ajo') continue
    deposits.push({
      ref: t.ref, at: t.createdAt, amount: money(t.amount), fee: money(t.feeTaken), kind, method: depositMethod(t),
      agentId: owner, collectorId: t.paidByAgentId ?? t.agentId, customerId: c.id, customerName: name(c), customerCode: c.customerId,
      planLabel: planLabel(t.plan?.cadence ?? '', kind),
    })
  }
  const inCur = (d: Date) => d >= range.start && d < range.end

  return {
    range, prev, ...(agentId ? { scopeAgentId: agentId } : {}),
    deposits: deposits.filter((d) => inCur(d.at)),
    prevDeposits: deposits.filter((d) => !inCur(d.at)),
    regFromSavings,
    registrationFees: registrationFees.filter((r) => inCur(r.at)),
    prevRegistrationFees: registrationFees.filter((r) => !inCur(r.at)),
    redemptions: redemptions.flatMap((r) => {
      const c = cust.get(r.savingsPlan.customerId)
      if (!c) return []
      return [{
        ref: r.ref, requestedAt: r.requestedAt, decidedAt: r.decidedAt, group: redemptionGroup(r.status), type: r.type === 'early' ? 'early' as const : 'matured' as const,
        kind: saverKind(c.type), gross: money(r.balance), fee: money(r.penalty), feeAgent: money(r.feeAgent), interest: money(r.interestAmount), paid: money(r.netPayout),
        method: /bank/i.test(r.payoutMethod) ? 'transfer' as const : 'cash' as const,
        agentId: c.agentId, customerName: name(c), customerCode: c.customerId, approvedBy: r.decidedBy ?? r.agentApprovedBy ?? '—',
      }]
    }),
    agents: agents.map((a) => ({ id: a.id, code: a.agentId, name: a.name, joined: a.createdAt, location: a.location, walletBalance: money(a.walletBalance) })),
    savers: customers.map((c) => ({ id: c.id, code: c.customerId, name: name(c), kind: saverKind(c.type), agentId: c.agentId, createdAt: c.createdAt, registrationFeeOwed: money(c.registrationFeeOwed) })),
    plans: plans.flatMap((p) => {
      const c = cust.get(p.customerId)
      if (!c) return []
      const kind = saverKind(c.type)
      const lastDeposit = last.get(p.id) ?? null
      return [{
        id: p.id, customerId: p.customerId, agentId: c.agentId, kind, cadence: p.cadence, label: planLabel(p.cadence, kind), balance: money(p.balance), status: p.status,
        startDate: p.startDate, maturityDate: p.maturityDate, lastDeposit, ...behindDaysOf({ ...p, lastDeposit }, asOf),
      }]
    }),
    ledger: ledger.map((l) => ({ at: l.createdAt, agentId: l.agentId, party: l.party, source: l.source, amount: money(l.amount) })),
    withdrawals: withdrawals.map((w) => ({ at: w.decidedAt ?? range.start, agentId: w.agentId, kind: 'cash' as const, amount: money(w.amount) })),
    funds: { start: fundsStart, end: fundsEnd, prevStart: fundsPrevStart },
    bonusOwed,
  }
}
