import { NextResponse, after } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { runDueOnce } from '@/lib/bulk-send'
import { getBulkSettings } from '@/lib/bulk-message-settings'
import { kudiBalance } from '@/lib/kudisms-balance'

export const maxDuration = 300

/**
 * Send again to the people it failed for, or carry on a send that stopped after repeated failures.
 * Texts marked Unknown (the gateway timed out, so they may have gone) are left alone so nobody is charged twice.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const { id } = await ctx.params
  const left = await prisma.bulkMessageRecipient.aggregate({ where: { bulkMessageId: id, channel: 'sms', status: { in: ['Failed', 'Waiting'] } }, _sum: { pages: true } })
  const pages = left._sum.pages ?? 0
  if (pages > 0) {
    const [{ smsPricePerPage }, balance] = await Promise.all([getBulkSettings(prisma), kudiBalance()])
    if (balance !== null && pages * smsPricePerPage > balance) {
      return NextResponse.json({ error: 'Your KudiSMS balance can’t cover the texts still to send. Top up, then try again.' }, { status: 400 })
    }
  }
  // One transaction, so the sender never sees the send reopened before its failed rows are waiting again.
  const result = await prisma.$transaction(async tx => {
    const reopened = await tx.bulkMessage.updateMany({ where: { id, status: { in: ['Done', 'Stopped'] } }, data: { status: 'Sending', notSentReason: null, finishedAt: null } })
    if (reopened.count !== 1) return null
    const failed = await tx.bulkMessageRecipient.updateMany({ where: { bulkMessageId: id, status: 'Failed' }, data: { status: 'Waiting', error: null, claimedAt: null } })
    if (failed.count) await tx.bulkMessage.update({ where: { id }, data: { failedCount: { decrement: failed.count } } })
    return failed
  })
  if (!result) {
    const exists = await prisma.bulkMessage.findUnique({ where: { id }, select: { id: true } })
    return exists
      ? NextResponse.json({ error: 'Only a finished or stopped send can be retried.' }, { status: 409 })
      : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  const failed = result
  await logAudit({ action: 'bulk_message_retried', entity: 'BulkMessage', entityId: id, actorType: 'admin', actorId: guard.actor.id, actorName: guard.actor.name, details: `Retrying ${failed.count} failed message(s)` })
  after(() => runDueOnce().catch(err => console.error('[bulk-messages] retry run failed:', err instanceof Error ? err.message : 'unknown')))
  return NextResponse.json({ ok: true, retrying: failed.count })
}
