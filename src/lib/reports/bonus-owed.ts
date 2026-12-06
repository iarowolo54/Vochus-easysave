// Referral bonus money the company owes customers at a moment: what's left in their referral bonus balances, plus
// bank withdrawals asked for but not yet paid (the balance is taken off when they ask). Every change to a bonus balance
// writes a CustomerWalletEntry with the balance after it (src/lib/bonus-wallet.ts, referral-bonus.ts), so any past
// moment is exact: each customer's last entry before it. A rejected withdrawal is booked back with its own entry.
import type { PrismaClient } from '@prisma/client'
import { money } from '@/lib/money'

export type BonusEntryRow = { customerId: string; at: Date; balanceAfter: number }
export type BonusWithdrawalRow = { customerId: string; amount: number; requestedAt: Date; decidedAt: Date | null }
export type BonusOwed = { total: number; byAgent: Map<string, number> }

/** Owed at `end`, split by each customer's agent (`agentOf`). */
export function bonusOwedAt(entries: BonusEntryRow[], withdrawals: BonusWithdrawalRow[], end: Date, agentOf: Map<string, string>): BonusOwed {
  const last = new Map<string, BonusEntryRow>()
  for (const e of entries) {
    if (e.at >= end) continue
    const prev = last.get(e.customerId)
    if (!prev || e.at >= prev.at) last.set(e.customerId, e)
  }
  const byCustomer = new Map<string, number>()
  for (const [id, e] of last) byCustomer.set(id, e.balanceAfter)
  for (const w of withdrawals) {
    if (w.requestedAt < end && (!w.decidedAt || w.decidedAt >= end)) byCustomer.set(w.customerId, (byCustomer.get(w.customerId) ?? 0) + w.amount)
  }
  const byAgent = new Map<string, number>()
  let total = 0
  for (const [id, v] of byCustomer) {
    if (money(v) <= 0) continue
    total += v
    const agent = agentOf.get(id)
    if (agent) byAgent.set(agent, money((byAgent.get(agent) ?? 0) + v))
  }
  return { total: money(total), byAgent }
}

/** Owed at the start and end of a range. */
export async function loadBonusOwed(db: PrismaClient, start: Date, end: Date, agentOf: Map<string, string>): Promise<{ start: BonusOwed; end: BonusOwed }> {
  const [entries, withdrawals] = await Promise.all([
    db.customerWalletEntry.findMany({ where: { createdAt: { lt: end } }, select: { customerId: true, createdAt: true, balanceAfter: true } }),
    db.bonusWithdrawal.findMany({ where: { requestedAt: { lt: end }, OR: [{ decidedAt: null }, { decidedAt: { gte: start } }] }, select: { customerId: true, amount: true, requestedAt: true, decidedAt: true } }),
  ])
  const rows = entries.map((e) => ({ customerId: e.customerId, at: e.createdAt, balanceAfter: e.balanceAfter }))
  return { start: bonusOwedAt(rows, withdrawals, start, agentOf), end: bonusOwedAt(rows, withdrawals, end, agentOf) }
}
