import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { parseWheel } from '@/lib/spin'
import { saveWheel } from '@/lib/spin-play'

/** Replaces the wheel. Prizes already won keep the amount they were won at. */
export async function PUT(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response
  const parsed = parseWheel(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  await saveWheel(prisma, parsed.slices, guard.actor)
  return NextResponse.json({ ok: true })
}
