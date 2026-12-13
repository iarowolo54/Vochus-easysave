// Customer photos taken by agents wait for the super admin (docs/superpowers/specs/2026-11-12-customer-photo-deadline-design.md).
// Only an approved photo reaches Customer.photoUrl; until then the old photo (or none) stays. One waiting photo per
// customer, enforced by the unique pendingCustomerId. Online customers' own photos don't come through here.
import type { PrismaClient } from '@prisma/client'
import { validatePhoto } from '@/lib/photo'
import { notifications, notify } from '@/lib/notifications'
import { asCustomerType } from '@/lib/customer-type'
import { getPhotoDeadline, lastSaveDay, photoPhase, photoStatusOf } from '@/lib/photo-deadline'

type Fail = { ok: false; status: 400 | 404 | 409; error: string }
type Admin = { id?: string; name: string; type: string }

const DECIDED = 'This photo has already been checked.'
const CHANGED = 'The agent sent a newer photo. Open it again to check that one.'

/** The submittedAt the admin's screen showed, so a decision only ever applies to the photo they actually saw. */
function seenAt(v: unknown): Date | null {
  const d = typeof v === 'string' || v instanceof Date ? new Date(v) : null
  return d && !isNaN(d.getTime()) ? d : null
}

export async function submitAgentPhoto(
  client: PrismaClient,
  i: { customerDbId: string; agent: { id: string; name: string; agentId: string }; photoUrl: unknown },
): Promise<{ ok: true; requestId: string } | Fail> {
  if (typeof i.photoUrl !== 'string' || !i.photoUrl) return { ok: false, status: 400, error: 'Take a photo of the customer’s face.' }
  const check = validatePhoto(i.photoUrl)
  if (!check.ok) return { ok: false, status: 400, error: check.error }
  const photoUrl = i.photoUrl

  // Own-the-data: only the customer's own agent.
  const customer = await client.customer.findFirst({ where: { id: i.customerDbId, agentId: i.agent.id }, select: { id: true, firstName: true, lastName: true, customerId: true, photoUrl: true } })
  if (!customer) return { ok: false, status: 404, error: 'Customer not found' }
  // A customer who already has an approved photo keeps it until the office asks for a new one.
  if (customer.photoUrl) {
    const latest = (await latestPhotoRequests(client, [customer.id])).get(customer.id) ?? null
    if (!agentMaySendPhoto(true, latest)) return { ok: false, status: 409, error: 'This customer already has a photo. The office will ask if they need a new one.' }
  }

  const now = new Date()
  const requestId = await client.$transaction(async tx => {
    // notify: none — submitting only queues the photo for the super admin; the agent is told when it's decided
    const waiting = await tx.customerPhotoRequest.updateMany({
      where: { pendingCustomerId: customer.id, status: 'Pending' },
      data: { photoUrl, submittedAt: now, agentId: i.agent.id },
    })
    // An office ask (Requested) becomes the waiting photo, so the ask and the answer are one request.
    const asked = waiting.count === 1 ? null : await tx.customerPhotoRequest.findFirst({ where: { customerId: customer.id, status: 'Requested' }, orderBy: { submittedAt: 'desc' }, select: { id: true } })
    const id = waiting.count === 1
      ? (await tx.customerPhotoRequest.findUniqueOrThrow({ where: { pendingCustomerId: customer.id }, select: { id: true } })).id
      : asked
        ? (await tx.customerPhotoRequest.update({
            where: { id: asked.id },
            data: { status: 'Pending', photoUrl, submittedAt: now, agentId: i.agent.id, pendingCustomerId: customer.id, rejectReason: null, decidedAt: null, decidedBy: null, decidedById: null },
            select: { id: true },
          })).id
        : (await tx.customerPhotoRequest.create({ data: { customerId: customer.id, agentId: i.agent.id, photoUrl, pendingCustomerId: customer.id }, select: { id: true } })).id
    await tx.auditLog.create({
      data: {
        action: 'customer_photo_submitted', entity: 'CustomerPhotoRequest', entityId: id, actorType: 'agent', actorId: i.agent.id, actorName: i.agent.name,
        details: `Agent ${i.agent.name} (${i.agent.agentId}) sent a photo of ${customer.firstName} ${customer.lastName} (${customer.customerId}) for checking${customer.photoUrl ? ', to replace their current one' : ''}`,
      },
    })
    return id
  })
  return { ok: true, requestId }
}

/**
 * Whether the agent may send a photo: always when the customer has none; when they have one, only after the office
 * asked for a new one (Requested), while that new one waits (Pending), or after it was rejected (Rejected).
 */
export function agentMaySendPhoto(hasPhoto: boolean, latest: { status: string } | null): boolean {
  if (!hasPhoto) return true
  return latest?.status === 'Requested' || latest?.status === 'Pending' || latest?.status === 'Rejected'
}

/**
 * For a customer who has a photo: where the office's ask for a new one stands ('asked', 'pending', 'rejected'), or null
 * when nothing is asked. Saving is never paused by this; only a missing photo pauses it.
 */
export function photoRetakeOf(hasPhoto: boolean, latest: { status: string; rejectReason: string | null } | null): { state: 'asked' | 'pending' | 'rejected'; reason: string | null } | null {
  if (!hasPhoto || !latest) return null
  if (latest.status === 'Requested') return { state: 'asked', reason: latest.rejectReason }
  if (latest.status === 'Pending') return { state: 'pending', reason: null }
  if (latest.status === 'Rejected') return { state: 'rejected', reason: latest.rejectReason }
  return null
}

/**
 * The office asks the customer's agent for a new photo of a customer who already has one. Recorded as a request with
 * status Requested (no photo yet, the reason in rejectReason); the agent's next photo goes through the usual check.
 */
export async function askForNewPhoto(client: PrismaClient, i: { customerDbId: string; admin: Admin; reason: string }): Promise<{ ok: true } | Fail> {
  const reason = i.reason.trim()
  if (reason.length < 3 || reason.length > 300) return { ok: false, status: 400, error: 'Say why a new photo is needed (3 to 300 characters).' }
  const customer = await client.customer.findUnique({ where: { id: i.customerDbId }, select: { id: true, firstName: true, lastName: true, customerId: true, photoUrl: true, agentId: true } })
  if (!customer) return { ok: false, status: 404, error: 'Customer not found' }
  if (!customer.photoUrl) return { ok: false, status: 409, error: 'This customer has no photo yet. Their agent is already asked to add one.' }
  const latest = (await latestPhotoRequests(client, [customer.id])).get(customer.id) ?? null
  if (latest?.status === 'Requested') return { ok: false, status: 409, error: 'A new photo has already been asked for.' }
  if (latest?.status === 'Pending') return { ok: false, status: 409, error: 'A new photo is already waiting to be checked.' }
  const customerName = `${customer.firstName} ${customer.lastName}`
  const now = new Date()
  await client.$transaction(async tx => {
    const row = await tx.customerPhotoRequest.create({
      data: { customerId: customer.id, agentId: customer.agentId, status: 'Requested', rejectReason: reason, submittedAt: now, decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null },
      select: { id: true },
    })
    // notify: customerPhotoRequested
    await notify(tx, notifications.customerPhotoRequested({ id: row.id, agentId: customer.agentId, customerName }))
    await tx.auditLog.create({
      data: { action: 'customer_photo_requested', entity: 'CustomerPhotoRequest', entityId: row.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Asked for a new photo of ${customerName} (${customer.customerId}): ${reason}` },
    })
  })
  return { ok: true }
}

async function load(client: PrismaClient, id: string) {
  return client.customerPhotoRequest.findUnique({
    where: { id },
    select: { id: true, status: true, agentId: true, customerId: true, photoUrl: true, customer: { select: { firstName: true, lastName: true, customerId: true } } },
  })
}

export async function approvePhotoRequest(client: PrismaClient, i: { id: string; admin: Admin; seenSubmittedAt: unknown }): Promise<{ ok: true } | Fail> {
  const seen = seenAt(i.seenSubmittedAt)
  if (!seen) return { ok: false, status: 400, error: 'Open the photo before approving it.' }
  const r = await load(client, i.id)
  if (!r) return { ok: false, status: 404, error: 'Photo not found.' }
  if (r.status !== 'Pending') return { ok: false, status: 409, error: DECIDED }
  const customerName = `${r.customer.firstName} ${r.customer.lastName}`
  const now = new Date()
  const done = await client.$transaction(async tx => {
    // The photo is taken from the very version the admin saw: a newer submission changes submittedAt and fails this.
    const row = await tx.customerPhotoRequest.findFirst({ where: { id: r.id, status: 'Pending', submittedAt: seen }, select: { photoUrl: true } })
    if (!row?.photoUrl) return false
    const photoUrl = row.photoUrl
    // notify: customerPhotoApproved
    const claimed = await tx.customerPhotoRequest.updateMany({
      where: { id: r.id, status: 'Pending', submittedAt: seen },
      data: { status: 'Approved', decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null, pendingCustomerId: null, photoUrl: null, rejectReason: null },
    })
    if (claimed.count !== 1) return false
    await tx.customer.update({ where: { id: r.customerId }, data: { photoUrl } })
    await notify(tx, notifications.customerPhotoApproved({ id: r.id, agentId: r.agentId, customerName }))
    await tx.auditLog.create({
      data: { action: 'customer_photo_approved', entity: 'CustomerPhotoRequest', entityId: r.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Approved the photo of ${customerName} (${r.customer.customerId})` },
    })
    return true
  })
  if (done) return { ok: true }
  const now2 = await client.customerPhotoRequest.findUnique({ where: { id: r.id }, select: { status: true } })
  return { ok: false, status: 409, error: now2?.status === 'Pending' ? CHANGED : DECIDED }
}

export async function rejectPhotoRequest(client: PrismaClient, i: { id: string; admin: Admin; reason: string; seenSubmittedAt: unknown }): Promise<{ ok: true } | Fail> {
  const seen = seenAt(i.seenSubmittedAt)
  if (!seen) return { ok: false, status: 400, error: 'Open the photo before rejecting it.' }
  const reason = i.reason.trim()
  if (reason.length < 3 || reason.length > 300) return { ok: false, status: 400, error: 'Say what’s wrong with the photo (3 to 300 characters).' }
  const r = await load(client, i.id)
  if (!r) return { ok: false, status: 404, error: 'Photo not found.' }
  if (r.status !== 'Pending') return { ok: false, status: 409, error: DECIDED }
  const customerName = `${r.customer.firstName} ${r.customer.lastName}`
  const now = new Date()
  const done = await client.$transaction(async tx => {
    // notify: customerPhotoRejected
    const claimed = await tx.customerPhotoRequest.updateMany({
      where: { id: r.id, status: 'Pending', submittedAt: seen },
      data: { status: 'Rejected', decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null, pendingCustomerId: null, photoUrl: null, rejectReason: reason },
    })
    if (claimed.count !== 1) return false
    await notify(tx, notifications.customerPhotoRejected({ id: r.id, agentId: r.agentId, customerName, decidedAt: now }))
    await tx.auditLog.create({
      data: { action: 'customer_photo_rejected', entity: 'CustomerPhotoRequest', entityId: r.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Rejected the photo of ${customerName} (${r.customer.customerId}): ${reason}` },
    })
    return true
  })
  if (done) return { ok: true }
  const now2 = await client.customerPhotoRequest.findUnique({ where: { id: r.id }, select: { status: true } })
  return { ok: false, status: 409, error: now2?.status === 'Pending' ? CHANGED : DECIDED }
}

/** The newest photo request per customer (status and reject reason only, never the photo), for list screens. */
export async function latestPhotoRequests(client: PrismaClient, customerIds: string[]): Promise<Map<string, { status: string; rejectReason: string | null }>> {
  const out = new Map<string, { status: string; rejectReason: string | null }>()
  if (!customerIds.length) return out
  const rows = await client.customerPhotoRequest.findMany({
    where: { customerId: { in: customerIds } }, orderBy: { submittedAt: 'desc' }, select: { customerId: true, status: true, rejectReason: true },
  })
  for (const r of rows) if (!out.has(r.customerId)) out.set(r.customerId, { status: r.status, rejectReason: r.rejectReason })
  return out
}

/** The photo-deadline state the customer app reads (never the photo itself): /api/customer/me and /api/customer/photo. */
export async function customerPhotoInfo(client: PrismaClient, c: { id: string; type: string; photoUrl: string | null; detailsPending?: boolean; agent: { name: string } }) {
  const hasPhoto = !!c.photoUrl
  const [deadline, latest] = await Promise.all([getPhotoDeadline(client), hasPhoto ? null : latestPhotoRequests(client, [c.id])])
  const { status, rejectReason } = photoStatusOf(hasPhoto, latest?.get(c.id) ?? null)
  return {
    status, rejectReason,
    deadline: deadline?.toISOString() ?? null,
    lastDay: deadline ? lastSaveDay(deadline) : null,
    phase: photoPhase(deadline, new Date()),
    canTakeOwn: asCustomerType(c.type) === 'online' && !hasPhoto,
    agentName: c.agent.name,
    // A Spin & Win winner's slim account: the app asks for all their saver details (photo included) in one go.
    detailsPending: !!c.detailsPending,
  }
}
