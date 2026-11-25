import { NextRequest, NextResponse } from 'next/server'
import { requireAnyPermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { askForNewPhoto } from '@/lib/customer-photo-request'

// The office asks the customer's agent for a new photo of a customer who already has one. Until then the agent can't
// replace an approved photo (src/lib/customer-photo-request.ts).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAnyPermission([['customers', 'manage'], ['customer-requests', 'manage']])
  if (!guard.ok) return guard.response
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { reason?: unknown } | null
  const reason = typeof body?.reason === 'string' ? body.reason : ''
  const r = await askForNewPhoto(prisma, { customerDbId: id, admin: guard.actor, reason })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true })
}
