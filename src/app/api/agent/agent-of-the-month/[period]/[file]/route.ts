// The signed-in agent's own Agent of the Month picture or certificate. Only the winning agent can open them.
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { winnerFileName } from '@/lib/agent-award-winner'

export async function GET(req: NextRequest, context: { params: Promise<{ period: string; file: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const agent = await prisma.agent.findFirst({ where: { agentId: session.user.agentId }, select: { id: true } })
  if (!agent) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { period, file } = await context.params
  const kind = file === 'flyer.jpg' ? 'flyer' : file === 'certificate.jpg' ? 'certificate' : null
  if (!kind || !/^\d{4}-\d{2}$/.test(period)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Owner in the where: another agent's month is simply not found.
  const w = await prisma.monthlyWinner.findFirst({
    where: { period, agentId: agent.id },
    select: { agent: { select: { name: true } }, flyerJpg: kind === 'flyer', certificateJpg: kind === 'certificate' },
  })
  const bytes = w && (kind === 'flyer' ? w.flyerJpg : w.certificateJpg)
  if (!w || !bytes) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const download = req.nextUrl.searchParams.get('download') === '1'
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      ...(download ? { 'Content-Disposition': `attachment; filename="${winnerFileName(kind, w.agent.name, period)}"` } : {}),
    },
  })
}
