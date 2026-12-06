import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAgent } from '@/app/api/customers/requests/_agent'

type Own =
  | { ok: true; agent: { id: string; agentId: string; name: string }; customer: { id: string; type: string; walletBalance: number; phone: string; firstName: string; email: string | null; emailVerifiedAt: Date | null } }
  | { ok: false; response: NextResponse }

/** The signed-in agent and one of their own customers (404 for anyone else's). */
export async function ownCustomer(id: string, cashOnly: boolean): Promise<Own> {
  const guard = await requireAgent()
  if (!guard.ok) return guard
  const customer = await prisma.customer.findFirst({
    where: { id, agentId: guard.agent.id },
    select: { id: true, type: true, walletBalance: true, phone: true, firstName: true, email: true, emailVerifiedAt: true },
  })
  if (!customer) return { ok: false, response: NextResponse.json({ error: 'Customer not found' }, { status: 404 }) }
  if (cashOnly && customer.type !== 'offline') return { ok: false, response: NextResponse.json({ error: 'Online customers move or withdraw their bonus themselves.' }, { status: 403 }) }
  return { ok: true, agent: guard.agent, customer }
}
