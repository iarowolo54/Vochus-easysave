import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { getBulkSettings, parseBulkSettings, saveBulkSettings } from '@/lib/bulk-message-settings'

export async function GET() {
  const guard = await requirePermission('bulk-messages', 'view')
  if (!guard.ok) return guard.response
  return NextResponse.json(await getBulkSettings(prisma))
}

export async function PUT(req: NextRequest) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const parsed = parseBulkSettings(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const before = await getBulkSettings(prisma)
  return NextResponse.json(await saveBulkSettings(prisma, parsed.value, before, { actorId: guard.actor.id, actorName: guard.actor.name }))
}
