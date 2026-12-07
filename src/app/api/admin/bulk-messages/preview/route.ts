import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { parseBulkRequest } from '@/lib/bulk-audience'
import { buildPreview, publicPreview } from '@/lib/bulk-preview'

/** The confirm screen: who it reaches, pages, cost, skipped, a sample, balance and warnings. Writes nothing. */
export async function POST(req: NextRequest) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const now = new Date()
  const parsed = parseBulkRequest(await req.json().catch(() => null), now)
  if (!parsed.ok) return NextResponse.json({ error: 'Check the highlighted fields.', errors: parsed.errors }, { status: 400 })
  const preview = await buildPreview(prisma, parsed.value, now, { assignCodes: false })
  return NextResponse.json(publicPreview(preview))
}
