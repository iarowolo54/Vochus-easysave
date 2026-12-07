import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { parseBulkRequest, type BulkFilters } from '@/lib/bulk-audience'
import { buildPreview, refuseReason } from '@/lib/bulk-preview'
import { bulkSummary, EDIT_CUTOFF_MS, maskContact, maskText } from '@/lib/bulk-message-rules'

const PAGE = 50

/** One send with its recipients, 50 at a time; ?status=Failed to see only failures. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('bulk-messages', 'view')
  if (!guard.ok) return guard.response
  const { id } = await ctx.params
  // Staff who can only view sends see phone numbers and emails masked; those who can send see them in full.
  const canManage = (await requirePermission('bulk-messages', 'manage')).ok
  const m = await prisma.bulkMessage.findUnique({ where: { id } })
  if (!m) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const page = Math.max(1, Number(req.nextUrl.searchParams.get('page')) || 1)
  const st = req.nextUrl.searchParams.get('status')
  const where = { bulkMessageId: id, ...(st && ['Waiting', 'Sending', 'Sent', 'Failed', 'Unknown'].includes(st) ? { status: st } : {}) }
  const [recipients, total, byStatus] = await Promise.all([
    prisma.bulkMessageRecipient.findMany({
      where, orderBy: { id: 'asc' }, skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, kind: true, displayId: true, name: true, channel: true, to: true, pages: true, status: true, error: true, sentAt: true },
    }),
    prisma.bulkMessageRecipient.count({ where }),
    prisma.bulkMessageRecipient.groupBy({ by: ['status'], where: { bulkMessageId: id }, _count: true }),
  ])
  const { filters: raw, idemKey: _k, ...rest } = m
  void _k
  const filters = JSON.parse(raw) as BulkFilters
  // Names of hand-picked people, so a scheduled send can be edited with them shown.
  const [pc, pa] = await Promise.all([
    filters.pickedCustomerIds.length ? prisma.customer.findMany({ where: { id: { in: filters.pickedCustomerIds } }, select: { id: true, customerId: true, firstName: true, lastName: true, type: true } }) : [],
    filters.pickedAgentIds.length ? prisma.agent.findMany({ where: { id: { in: filters.pickedAgentIds } }, select: { id: true, agentId: true, name: true } }) : [],
  ])
  const picked = [
    ...pc.map(c => ({ kind: 'customer' as const, id: c.id, displayId: c.customerId, name: `${c.firstName} ${c.lastName}`.trim(), note: c.type === 'online' ? 'Online customer' : 'Cash customer' })),
    ...pa.map(a => ({ kind: 'agent' as const, id: a.id, displayId: a.agentId, name: a.name, note: 'Agent' })),
  ]
  return NextResponse.json({
    send: { ...rest, filters, picked, summary: bulkSummary(filters) },
    counts: Object.fromEntries(byStatus.map(s => [s.status, s._count])),
    recipients: canManage ? recipients : recipients.map(r => ({ ...r, to: maskContact(r.to), error: maskText(r.error) })),
    total, page, pages: Math.max(1, Math.ceil(total / PAGE)),
  })
}

/** Change a scheduled send (who, how, text, time) until a minute before it goes. It stays scheduled. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('bulk-messages', 'manage')
  if (!guard.ok) return guard.response
  const { id } = await ctx.params
  const now = new Date()
  const parsed = parseBulkRequest(await req.json().catch(() => null), now)
  if (!parsed.ok) return NextResponse.json({ error: 'Check the highlighted fields.', errors: parsed.errors }, { status: 400 })
  const r = parsed.value
  if (!r.scheduledAt) return NextResponse.json({ error: 'Choose when it goes. To send it now, cancel this one and send a new message.', errors: { scheduledAt: 'Choose a date and time.' } }, { status: 400 })

  const preview = await buildPreview(prisma, r, now, { assignCodes: false })
  const refused = refuseReason(preview)
  if (refused) return NextResponse.json({ error: refused }, { status: 400 })

  const done = await prisma.bulkMessage.updateMany({
    where: { id, status: 'Scheduled', scheduledAt: { gt: new Date(now.getTime() + EDIT_CUTOFF_MS) } },
    data: {
      filters: JSON.stringify(r.filters), channelMode: r.channelMode, smsText: r.smsText, emailSubject: r.emailSubject, emailBody: r.emailBody,
      scheduledAt: r.scheduledAt, estPeople: preview.estimate.people, estSmsPages: preview.estimate.smsPages, estCost: preview.estimate.cost,
    },
  })
  if (done.count !== 1) {
    const exists = await prisma.bulkMessage.findUnique({ where: { id }, select: { id: true } })
    return exists
      ? NextResponse.json({ error: 'It has already started, so it can’t be changed.' }, { status: 409 })
      : NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  await logAudit({
    action: 'bulk_message_edited', entity: 'BulkMessage', entityId: id, actorType: 'admin', actorId: guard.actor.id, actorName: guard.actor.name,
    details: `Scheduled for ${r.scheduledAt.toISOString()}: ${bulkSummary(r.filters)}; est. ${preview.estimate.people} people, ₦${preview.estimate.cost}`,
  })
  return NextResponse.json({ id })
}
