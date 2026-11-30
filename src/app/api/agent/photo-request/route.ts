import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { openOwnPhotoRequest, ownPhotoStateOf, submitOwnPhoto } from '@/lib/agent-photo-request'

async function sessionAgent() {
  const session = await getServerSession(authOptions)
  // Fail closed: an undefined filter would match the first agent in the table.
  const agentId = session?.user?.agentId
  if (typeof agentId !== 'string' || !agentId) return null
  return prisma.agent.findUnique({ where: { agentId }, select: { id: true, name: true, agentId: true } })
}

/** Whether the office has asked this agent for a new photo of themselves, and why. Never the photo. */
export async function GET() {
  const agent = await sessionAgent()
  if (!agent) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const r = await openOwnPhotoRequest(prisma, agent.id)
  const state = ownPhotoStateOf(r)
  return NextResponse.json(
    { state, reason: r?.reason ?? null, rejectReason: state === 'rejected' ? r?.rejectReason ?? null : null },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

/** The agent sends a new live photo of themselves for the office to check. */
export async function POST(req: NextRequest) {
  const agent = await sessionAgent()
  if (!agent) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = (await req.json().catch(() => null)) as { photoUrl?: unknown } | null
  const r = await submitOwnPhoto(prisma, { agent, photoUrl: body?.photoUrl })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ ok: true })
}
