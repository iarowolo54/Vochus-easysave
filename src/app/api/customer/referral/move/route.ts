import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { moveBonusToSavings } from '@/lib/bonus-wallet'

/** Move some or all of the referral bonus into one of the customer's own open plans (no fee). */
export async function POST(req: NextRequest) {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = (await req.json().catch(() => null)) as { planId?: unknown; amount?: unknown } | null
  const r = await moveBonusToSavings(prisma, {
    customerId: session.id, planId: String(body?.planId ?? ''), amount: Number(body?.amount),
    by: { type: 'customer', id: session.id, name: session.name },
  })
  return r.ok ? NextResponse.json({ balance: r.balance }) : NextResponse.json({ error: r.error }, { status: r.status })
}
