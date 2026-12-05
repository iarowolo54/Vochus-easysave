// GET /api/admin/business-reports/agents — the agent list for the report picker (name and ID only).
import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

export async function GET() {
  const guard = await requirePermission('business-reports', 'view')
  if (!guard.ok) return guard.response
  const agents = await prisma.agent.findMany({ select: { id: true, agentId: true, name: true }, orderBy: { name: 'asc' } })
  return NextResponse.json({ agents: agents.map((a) => ({ id: a.id, code: a.agentId, name: a.name })) })
}
