import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'

/** Choices for the audience picker: agents, and the states and LGAs customers live in. */
export async function GET() {
  const guard = await requirePermission('bulk-messages', 'view')
  if (!guard.ok) return guard.response
  const [agents, places] = await Promise.all([
    prisma.agent.findMany({ select: { id: true, agentId: true, name: true, status: true }, orderBy: { name: 'asc' } }),
    prisma.customer.groupBy({ by: ['state', 'lga'], where: { state: { not: null } } }),
  ])
  const states = [...new Set(places.map(p => p.state!.trim()).filter(Boolean))].sort()
  const lgas = places.filter(p => p.lga?.trim()).map(p => ({ state: p.state!.trim(), lga: p.lga!.trim() }))
  return NextResponse.json({ agents, states, lgas: lgas.sort((a, b) => a.lga.localeCompare(b.lga)) })
}
