// Server side of src/lib/cash-periods.ts: a cash weekly/monthly plan's periods as the database has them.
import type { Prisma, PrismaClient, SavingsPlan } from '@prisma/client'
import { cashPeriods, lagosKey, type CashPeriod } from '@/lib/cash-periods'

type Client = PrismaClient | Prisma.TransactionClient

/** Every saving on the plan counts, at its full amount, for the period holding its Lagos day. Works inside a write. */
export async function loadCashPeriods(
  client: Client,
  plan: Pick<SavingsPlan, 'id' | 'startDate' | 'periodDays' | 'dailyAmount' | 'cadence'>,
  now: Date,
): Promise<CashPeriod[]> {
  const deposits = await client.transaction.findMany({
    where: { planId: plan.id, type: 'saving', status: 'Done' },
    select: { createdAt: true, amount: true },
  })
  return cashPeriods(plan, deposits, lagosKey(now))
}
