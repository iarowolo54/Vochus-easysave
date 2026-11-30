import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { approveAgentPhoto, askAgentForNewPhoto, cancelAgentPhotoRequest, rejectAgentPhoto } from '@/lib/agent-photo-request'

/** The agent's current photo and any open ask for a new one (with the photo they sent, while it waits). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('agents', 'view')
  if (!guard.ok) return guard.response
  const { id } = await params
  const agent = await prisma.agent.findUnique({ where: { id }, select: { photoUrl: true } })
  if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
  const request = await prisma.agentPhotoRequest.findUnique({
    where: { openAgentId: id },
    select: { status: true, reason: true, rejectReason: true, askedAt: true, askedBy: true, submittedAt: true, photoUrl: true },
  })
  const canManage = (await requirePermission('agents', 'manage')).ok
  return NextResponse.json({ photoUrl: agent.photoUrl ?? null, request, canManage }, { headers: { 'Cache-Control': 'no-store' } })
}

/** ask (reason) | cancel | approve (seenSubmittedAt) | reject (reason, seenSubmittedAt). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('agents', 'manage')
  if (!guard.ok) return guard.response
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { action?: unknown; reason?: unknown; seenSubmittedAt?: unknown } | null
  const admin = guard.actor
  const r =
    body?.action === 'ask' ? await askAgentForNewPhoto(prisma, { agentDbId: id, admin, reason: body.reason })
    : body?.action === 'cancel' ? await cancelAgentPhotoRequest(prisma, { agentDbId: id, admin })
    : body?.action === 'approve' ? await approveAgentPhoto(prisma, { agentDbId: id, admin, seenSubmittedAt: body.seenSubmittedAt })
    : body?.action === 'reject' ? await rejectAgentPhoto(prisma, { agentDbId: id, admin, reason: body.reason, seenSubmittedAt: body.seenSubmittedAt })
    : { ok: false as const, status: 400 as const, error: 'Unknown action' }
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true })
}
