import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { liftBlock } from '@/lib/spin-device'

const PAGE = 25

/** Devices stopped from Spin & Win for cheating, newest first. ?show=active (default) | lifted; ?page=1… */
export async function GET(req: NextRequest) {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response
  const sp = req.nextUrl.searchParams
  const lifted = sp.get('show') === 'lifted'
  const page = Math.max(1, Math.floor(Number(sp.get('page')) || 1))
  const where = lifted ? { liftedAt: { not: null } } : { liftedAt: null }
  const [rows, total] = await Promise.all([
    prisma.spinBlock.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, reason: true, details: true, createdAt: true, liftedAt: true, liftedBy: true, localKey: true, fpKey: true },
    }),
    prisma.spinBlock.count({ where }),
  ])
  // The spins this device made, so staff can see what it was trying (the keys themselves never leave the server).
  const out = await Promise.all(rows.map(async ({ localKey, fpKey, ...b }) => {
    const or = [...(localKey ? [{ localKey }] : []), ...(fpKey ? [{ fpKey }] : [])]
    const plays = or.length ? await prisma.spinPlay.findMany({ where: { OR: or }, orderBy: { createdAt: 'desc' }, take: 20, select: { email: true } }) : []
    const emails = [...new Set(plays.flatMap(p => (p.email ? [p.email] : [])))]
    return { ...b, spins: plays.length, emails: emails.slice(0, 3), moreEmails: Math.max(0, emails.length - 3) }
  }))
  return NextResponse.json({ rows: out, total, page, pageSize: PAGE })
}

/** Unblock a device: { id }. It gets one more chance; trying to cheat again blocks it again. */
export async function POST(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null
  if (typeof body?.id !== 'string' || !body.id) return NextResponse.json({ error: 'Choose a device.' }, { status: 400 })
  const r = await liftBlock(prisma, body.id, guard.actor)
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status })
}
