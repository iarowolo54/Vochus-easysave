import { NextRequest, NextResponse, after } from 'next/server'
import { Prisma } from '@prisma/client'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { parseBulkRequest, type BulkFilters } from '@/lib/bulk-audience'
import { buildPreview } from '@/lib/bulk-preview'
import { bulkSummary } from '@/lib/bulk-message-rules'
import { runDueOnce } from '@/lib/bulk-send'

export const maxDuration = 300

/** History: the latest sends, newest first, with live counts. */
export async function GET() {
  const guard = await requirePermission('bulk-messages', 'view')
  if (!guard.ok) return guard.response
  const rows = await prisma.bulkMessage.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true, status: true, filters: true, channelMode: true, smsText: true, emailSubject: true, scheduledAt: true, startedAt: true,
      finishedAt: true, notSentReason: true, estPeople: true, estSmsPages: true, estCost: true, sentCount: true, failedCount: true,
      smsPagesSent: true, createdByName: true, createdAt: true,
    },
  })
  const counts = await prisma.bulkMessageRecipient.groupBy({
    by: ['bulkMessageId'], where: { bulkMessageId: { in: rows.map(r => r.id) }, status: { in: ['Waiting', 'Sending'] } }, _count: true,
  })
  const waiting = new Map(counts.map(c => [c.bulkMessageId, c._count]))
  return NextResponse.json({
    sends: rows.map(({ filters, ...r }) => ({ ...r, summary: bulkSummary(JSON.parse(filters) as BulkFilters), waiting: waiting.get(r.id) ?? 0 })),
  })
}

/** Confirm: send now (recipients fixed now) or schedule (recipients worked out when it goes). */
export async function POST(req: NextRequest) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const now = new Date()
  const parsed = parseBulkRequest(await req.json().catch(() => null), now)
  if (!parsed.ok) return NextResponse.json({ error: 'Check the highlighted fields.', errors: parsed.errors }, { status: 400 })
  const r = parsed.value

  // Pressed twice, or the network retried: the same key returns the send already made.
  const existing = await prisma.bulkMessage.findUnique({ where: { idemKey: r.idemKey }, select: { id: true } })
  if (existing) return NextResponse.json({ id: existing.id, repeat: true })

  const sendNow = r.scheduledAt === null
  const preview = await buildPreview(prisma, r, now, { assignCodes: sendNow })
  if (preview.estimate.people === 0) return NextResponse.json({ error: 'Nobody in this group can be reached. Change who it goes to or how it is sent.' }, { status: 400 })
  if (preview.balanceShort) return NextResponse.json({ error: 'Your KudiSMS balance can’t cover this send. Top up, then try again.' }, { status: 400 })

  const data = {
    status: sendNow ? 'Sending' : 'Scheduled',
    filters: JSON.stringify(r.filters),
    channelMode: r.channelMode,
    smsText: r.smsText,
    emailSubject: r.emailSubject,
    emailBody: r.emailBody,
    scheduledAt: r.scheduledAt ?? now,
    startedAt: sendNow ? now : null,
    estPeople: preview.estimate.people,
    estSmsPages: preview.estimate.smsPages,
    estCost: preview.estimate.cost,
    idemKey: r.idemKey,
    createdById: guard.actor.id ?? null,
    createdByName: guard.actor.name,
  }
  let id: string
  try {
    id = await prisma.$transaction(async tx => {
      const m = await tx.bulkMessage.create({ data, select: { id: true } })
      if (sendNow) {
        for (let i = 0; i < preview.recipients.length; i += 200) {
          await tx.bulkMessageRecipient.createMany({ data: preview.recipients.slice(i, i + 200).map(d => ({ ...d, bulkMessageId: m.id })) })
        }
      }
      return m.id
    })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const again = await prisma.bulkMessage.findUnique({ where: { idemKey: r.idemKey }, select: { id: true } })
      if (again) return NextResponse.json({ id: again.id, repeat: true })
    }
    throw e
  }

  const est = preview.estimate
  await logAudit({
    action: 'bulk_message_created', entity: 'BulkMessage', entityId: id, actorType: 'admin', actorId: guard.actor.id, actorName: guard.actor.name,
    details: `${sendNow ? 'Sent now' : `Scheduled for ${data.scheduledAt.toISOString()}`}: ${bulkSummary(r.filters)}; ${r.channelMode} channels; ${est.people} people, ${est.sms} SMS (${est.smsPages} pages, est. ₦${est.cost}), ${est.email} emails`,
  })
  if (sendNow) after(() => runDueOnce().catch(err => console.error('[bulk-messages] send run failed:', err instanceof Error ? err.message : 'unknown')))
  return NextResponse.json({ id })
}
