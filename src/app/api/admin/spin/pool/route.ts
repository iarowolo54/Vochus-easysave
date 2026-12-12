import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { adjustPool } from '@/lib/spin-play'

/** Add to (delta > 0) or take out of (delta < 0) the Spin & Win pool, with a note. */
export async function POST(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response
  const body = (await req.json().catch(() => null)) as { delta?: unknown; note?: unknown } | null
  const delta = typeof body?.delta === 'number' ? body.delta : NaN
  const r = await adjustPool(prisma, delta, typeof body?.note === 'string' ? body.note : '', guard.actor)
  return r.ok ? NextResponse.json({ free: r.free }) : NextResponse.json({ error: r.error }, { status: 400 })
}
