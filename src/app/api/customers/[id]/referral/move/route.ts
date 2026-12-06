import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { moveBonusToSavings } from '@/lib/bonus-wallet'
import { ownCustomer } from '../_own'

/** A cash customer's agent moves their referral bonus into one of their plans (no fee). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownCustomer((await params).id, true)
  if (!own.ok) return own.response
  const body = (await req.json().catch(() => null)) as { planId?: unknown; amount?: unknown } | null
  const r = await moveBonusToSavings(prisma, {
    customerId: own.customer.id, planId: String(body?.planId ?? ''), amount: Number(body?.amount),
    by: { type: 'agent', id: own.agent.id, name: own.agent.name },
  })
  return r.ok ? NextResponse.json({ balance: r.balance }) : NextResponse.json({ error: r.error }, { status: r.status })
}
