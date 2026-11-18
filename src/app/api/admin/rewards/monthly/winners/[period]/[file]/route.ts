// Super admin: one Agent of the Month picture (flyer.jpg or certificate.jpg). ?download=1 saves it with a readable name.
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { winnerFileName } from '@/lib/agent-award-winner'

export async function GET(req: NextRequest, context: { params: Promise<{ period: string; file: string }> }) {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response

  const { period, file } = await context.params
  const kind = file === 'flyer.jpg' ? 'flyer' : file === 'certificate.jpg' ? 'certificate' : null
  if (!kind || !/^\d{4}-\d{2}$/.test(period)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const w = await prisma.monthlyWinner.findUnique({
    where: { period },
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
