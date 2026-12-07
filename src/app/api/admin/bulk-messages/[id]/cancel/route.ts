import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { EDIT_CUTOFF_MS } from '@/lib/bulk-message-rules'

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const { id } = await ctx.params
  const now = new Date()
  const done = await prisma.bulkMessage.updateMany({
    where: { id, status: 'Scheduled', scheduledAt: { gt: new Date(now.getTime() + EDIT_CUTOFF_MS) } },
    data: { status: 'Cancelled', finishedAt: now },
  })
  if (done.count !== 1) {
    const exists = await prisma.bulkMessage.findUnique({ where: { id }, select: { id: true } })
    return exists
      ? NextResponse.json({ error: 'It has already started, so it can’t be cancelled.' }, { status: 409 })
      : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  await logAudit({ action: 'bulk_message_cancelled', entity: 'BulkMessage', entityId: id, actorType: 'admin', actorId: guard.actor.id, actorName: guard.actor.name, details: 'Scheduled bulk message cancelled' })
  return NextResponse.json({ ok: true })
}
