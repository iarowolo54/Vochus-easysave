// What one completed payout earned the agent and the office: the platform fees taken from that term's savings as they
// were made (less any refunded), plus whatever fee was taken at the payout itself. Read from the commission ledger, so
// it matches the agent's commission history.
import type { PrismaClient } from '@prisma/client'
import { money } from '@/lib/money'

export interface PayoutCommission {
  fromSavings: { fee: number; agent: number }
  atPayout: { fee: number; agent: number }
  agentTotal: number
}

type Row = { sourceRef: string; party: string; amount: number }

/** Splits ledger rows into the savings part and the payout part. Pure, for tests. */
export function sumPayoutCommission(rows: Row[], payoutRef: string): PayoutCommission {
  const add = (pick: (r: Row) => boolean) => money(rows.filter(pick).reduce((t, r) => t + r.amount, 0))
  const atPay = (r: Row) => r.sourceRef === payoutRef
  const fromSavings = { fee: add(r => !atPay(r)), agent: add(r => !atPay(r) && r.party === 'agent') }
  const atPayout = { fee: add(atPay), agent: add(r => atPay(r) && r.party === 'agent') }
  return { fromSavings, atPayout, agentTotal: money(fromSavings.agent + atPayout.agent) }
}

/** The commission behind one payout (a `redemption` transaction), or null when there is no such payout. */
export async function payoutCommission(client: Pick<PrismaClient, 'transaction' | 'commissionLedger'>, payoutRef: string): Promise<PayoutCommission | null> {
  const payout = await client.transaction.findUnique({ where: { ref: payoutRef }, select: { type: true, planId: true, createdAt: true } })
  if (!payout || payout.type !== 'redemption' || !payout.planId) return null
  // This term's savings: after the plan's previous payout, up to this one.
  const previous = await client.transaction.findFirst({
    where: { planId: payout.planId, type: 'redemption', createdAt: { lt: payout.createdAt } },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  })
  const savings = await client.transaction.findMany({
    where: { planId: payout.planId, type: 'saving', status: 'Done', createdAt: { lte: payout.createdAt, ...(previous ? { gt: previous.createdAt } : {}) } },
    select: { ref: true },
  })
  const rows = await client.commissionLedger.findMany({
    where: { sourceRef: { in: [...savings.map(s => s.ref), payoutRef] } },
    select: { sourceRef: true, party: true, amount: true },
  })
  return sumPayoutCommission(rows, payoutRef)
}
