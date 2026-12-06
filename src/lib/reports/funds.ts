// Funds held in savings plans at the end of a day. Plans only store today's balance, so past days come from the
// nightly snapshot when there is one, otherwise they're rebuilt by taking later changes back off today's balances.
//
// Every writer of SavingsPlan.balance (audited 2026-12-05) and the row it leaves:
//   saving routes, bulk, auto-debit, customer-settle  +(amount − feeTaken − registration fee)  Transaction 'saving' + 'registration_savings'
//   fee-refund                                         +fee                                     Transaction 'fee_refund'
//   referral bonus moved into a plan (bonus-wallet)    +amount                                  Transaction 'referral_bonus'
//   redemption payout (claim / close / settle)          balance → 0                              EarlyRedemption 'Approved' (.balance, .decidedAt)
// KNOWN GAPS (the rebuild can't see these, so a rebuilt figure can be off for the days they cover):
//   - An OTP payout takes the balance off when the code is sent (AwaitingOTP), not when it's paid; the rebuild books
//     it at decidedAt. Only days between the two differ.
//   - settlePlanAfterPayout leaves a deposit that landed mid-payout on a Redeemed plan: counted, but booked as above.
// Ajo plans (cadence 'ajo') are a separate product and are left out, as Ajo contributions are left out of deposits.
import type { PrismaClient } from '@prisma/client'
import { money } from '@/lib/money'
import { lagosKey } from '@/lib/cash-periods'
import { saverKind, type SaverKind } from './classify'
import { addDays, rangeOf, type DayKey } from './period'

export type AgentFunds = { cash: number; online: number }
export type FundsTotals = { cash: number; online: number; total: number; byAgent: Map<string, AgentFunds> }
export type FundsFigure = FundsTotals & { source: 'snapshot' | 'rebuilt' | 'live' }
export type BalanceChange = { at: Date; agentId: string; kind: SaverKind; delta: number }

export const DRIFT_CHECK_DAYS_BACK = 7

type TxnRow = { type: string; amount: number; feeTaken: number; createdAt: Date; agentId: string; customerType: string | null }
type PayoutRow = { balance: number; decidedAt: Date | null; agentId: string; customerType: string | null }

export function balanceChangesFrom(txns: TxnRow[], payouts: PayoutRow[]): BalanceChange[] {
  const out: BalanceChange[] = []
  for (const t of txns) {
    const kind = saverKind(t.customerType)
    if (t.type === 'saving') out.push({ at: t.createdAt, agentId: t.agentId, kind, delta: money(t.amount - t.feeTaken) })
    else if (t.type === 'registration_savings') out.push({ at: t.createdAt, agentId: t.agentId, kind, delta: -money(t.amount) })
    else if (t.type === 'fee_refund' || t.type === 'referral_bonus') out.push({ at: t.createdAt, agentId: t.agentId, kind, delta: money(t.amount) })
  }
  for (const p of payouts) {
    if (p.decidedAt) out.push({ at: p.decidedAt, agentId: p.agentId, kind: saverKind(p.customerType), delta: -money(p.balance) })
  }
  return out
}

function addTo(map: Map<string, AgentFunds>, agentId: string, kind: SaverKind, v: number) {
  const row = map.get(agentId) ?? { cash: 0, online: 0 }
  map.set(agentId, { ...row, [kind]: money(row[kind] + v) })
}

/** Funds at an earlier moment: today's figure minus every change after that moment. */
export function rebuildFunds(now: FundsTotals, changesAfter: BalanceChange[]): FundsTotals {
  const byAgent = new Map<string, AgentFunds>()
  for (const [k, v] of now.byAgent) byAgent.set(k, { ...v })
  let cash = now.cash
  let online = now.online
  for (const c of changesAfter) {
    if (c.kind === 'cash') cash -= c.delta
    else online -= c.delta
    addTo(byAgent, c.agentId, c.kind, -c.delta)
  }
  cash = money(cash)
  online = money(online)
  return { cash, online, total: money(cash + online), byAgent }
}

export async function fundsNow(db: PrismaClient): Promise<FundsTotals & { planCount: number }> {
  const plans = await db.savingsPlan.findMany({
    where: { cadence: { not: 'ajo' }, balance: { not: 0 } },
    select: { balance: true, customer: { select: { agentId: true, type: true } } },
  })
  const byAgent = new Map<string, AgentFunds>()
  let cash = 0
  let online = 0
  for (const p of plans) {
    const kind = saverKind(p.customer.type)
    if (kind === 'cash') cash += p.balance
    else online += p.balance
    addTo(byAgent, p.customer.agentId, kind, p.balance)
  }
  cash = money(cash)
  online = money(online)
  return { cash, online, total: money(cash + online), byAgent, planCount: plans.length }
}

/** Every balance change at or after `since`. */
export async function balanceChangesSince(db: PrismaClient, since: Date): Promise<BalanceChange[]> {
  const [txns, payouts] = await Promise.all([
    db.transaction.findMany({
      where: { createdAt: { gte: since }, status: 'Done', type: { in: ['saving', 'registration_savings', 'fee_refund', 'referral_bonus'] }, plan: { cadence: { not: 'ajo' } } },
      select: { type: true, amount: true, feeTaken: true, createdAt: true, customer: { select: { agentId: true, type: true } }, agentId: true },
    }),
    db.earlyRedemption.findMany({
      where: { status: 'Approved', decidedAt: { gte: since } },
      select: { balance: true, decidedAt: true, savingsPlan: { select: { customer: { select: { agentId: true, type: true } } } } },
    }),
  ])
  return balanceChangesFrom(
    txns.map((t) => ({ type: t.type, amount: t.amount, feeTaken: t.feeTaken, createdAt: t.createdAt, agentId: t.customer?.agentId ?? t.agentId, customerType: t.customer?.type ?? null })),
    payouts.map((p) => ({ balance: p.balance, decidedAt: p.decidedAt, agentId: p.savingsPlan.customer.agentId, customerType: p.savingsPlan.customer.type })),
  )
}

function fromSnapshot(s: { cashTotal: number; onlineTotal: number; total: number }, agents: { agentId: string; cash: number; online: number }[]): FundsFigure {
  return { cash: s.cashTotal, online: s.onlineTotal, total: s.total, byAgent: new Map(agents.map((a) => [a.agentId, { cash: a.cash, online: a.online }])), source: 'snapshot' }
}

async function rebuiltAtEndOf(db: PrismaClient, day: DayKey): Promise<FundsTotals> {
  const end = rangeOf(day, day).end
  return rebuildFunds(await fundsNow(db), await balanceChangesSince(db, end))
}

/** Funds held at the end of `day`: live for today or later, else the snapshot, else rebuilt. */
export async function fundsAtEndOf(db: PrismaClient, day: DayKey, now: Date): Promise<FundsFigure> {
  if (day >= lagosKey(now)) return { ...(await fundsNow(db)), source: 'live' }
  const snap = await db.fundsSnapshot.findUnique({ where: { day } })
  if (snap) return fromSnapshot(snap, await db.fundsSnapshotAgent.findMany({ where: { day }, select: { agentId: true, cash: true, online: true } }))
  return { ...(await rebuiltAtEndOf(db, day)), source: 'rebuilt' }
}

/** Save the funds held at the end of the Lagos day before `now`. Safe to run twice. */
export async function writeSnapshot(db: PrismaClient, now: Date): Promise<{ day: DayKey; total: number }> {
  const day = addDays(lagosKey(now), -1)
  const live = await fundsNow(db)
  const f = rebuildFunds(live, await balanceChangesSince(db, rangeOf(day, day).end))
  const data = { cashTotal: f.cash, onlineTotal: f.online, total: f.total, planCount: live.planCount }
  await db.$transaction([
    db.fundsSnapshot.upsert({ where: { day }, create: { day, ...data }, update: data }),
    db.fundsSnapshotAgent.deleteMany({ where: { day } }),
    db.fundsSnapshotAgent.createMany({ data: [...f.byAgent].map(([agentId, v]) => ({ day, agentId, cash: v.cash, online: v.online })) }),
  ])
  return { day, total: f.total }
}

/** How far the rebuild for an older snapshot day has moved from what was saved that night. Null if no snapshot. */
export async function checkDrift(db: PrismaClient, now: Date): Promise<{ day: DayKey; drift: number } | null> {
  const day = addDays(lagosKey(now), -1 - DRIFT_CHECK_DAYS_BACK)
  const snap = await db.fundsSnapshot.findUnique({ where: { day } })
  if (!snap) return null
  const rebuilt = await rebuiltAtEndOf(db, day)
  return { day, drift: money(Math.abs(rebuilt.total - snap.total)) }
}
