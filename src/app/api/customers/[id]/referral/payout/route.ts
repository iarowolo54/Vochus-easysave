import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { payOutCashBonus } from '@/lib/bonus-wallet'
import { ownCustomer } from '../_own'

/** The agent hands over the cash and enters the customer's code; the agent's wallet gets the same amount back. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownCustomer((await params).id, true)
  if (!own.ok) return own.response
  const body = (await req.json().catch(() => null)) as { amount?: unknown; resetId?: unknown; code?: unknown } | null
  const r = await payOutCashBonus(prisma, {
    customerId: own.customer.id, agent: { id: own.agent.id, name: own.agent.name },
    amount: Number(body?.amount), resetId: String(body?.resetId ?? ''), code: String(body?.code ?? ''),
  })
  return r.ok ? NextResponse.json({ balance: r.balance }) : NextResponse.json({ error: r.error }, { status: r.status })
}
