import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'

/** Search customers and agents to pick by hand: name, ID or phone. Only for staff who can send. */
export async function GET(req: NextRequest) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 60)
  if (q.length < 2) return NextResponse.json({ people: [] })
  const [customers, agents] = await Promise.all([
    prisma.customer.findMany({
      where: { status: { not: 'Converted' }, OR: [{ firstName: { contains: q } }, { lastName: { contains: q } }, { customerId: { contains: q } }, { phone: { contains: q } }] },
      select: { id: true, customerId: true, firstName: true, lastName: true, type: true },
      take: 15,
    }),
    prisma.agent.findMany({
      where: { OR: [{ name: { contains: q } }, { agentId: { contains: q } }, { phone: { contains: q } }] },
      select: { id: true, agentId: true, name: true },
      take: 10,
    }),
  ])
  return NextResponse.json({
    people: [
      ...customers.map(c => ({ kind: 'customer' as const, id: c.id, displayId: c.customerId, name: `${c.firstName} ${c.lastName}`.trim(), note: c.type === 'online' ? 'Online customer' : 'Cash customer' })),
      ...agents.map(a => ({ kind: 'agent' as const, id: a.id, displayId: a.agentId, name: a.name, note: 'Agent' })),
    ],
  })
}
