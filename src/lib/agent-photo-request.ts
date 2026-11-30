// The office asks an agent for a new photo of themselves (e.g. the sign-up photo is blurred or not their face).
// Requested -> agent takes a live photo -> Pending -> office Approves (it becomes Agent.photoUrl) or Rejects with a
// reason (back to the agent, still open). The office can also cancel an open ask. Nothing is blocked meanwhile.
// One open request per agent, enforced by the unique openAgentId.
import type { PrismaClient } from '@prisma/client'
import { validatePhoto } from '@/lib/photo'
import { notifications, notify } from '@/lib/notifications'

type Fail = { ok: false; status: 400 | 404 | 409; error: string }
type Admin = { id?: string; name: string; type: string }

export type OwnPhotoState = 'asked' | 'pending' | 'rejected'
const OPEN = ['Requested', 'Pending', 'Rejected']

const DECIDED = 'This photo has already been checked.'
const CHANGED = 'The agent sent a newer photo. Open it again to check that one.'

/** Where an open request stands for the agent's screens, or null when nothing is asked. */
export function ownPhotoStateOf(r: { status: string } | null): OwnPhotoState | null {
  if (!r) return null
  if (r.status === 'Requested') return 'asked'
  if (r.status === 'Pending') return 'pending'
  if (r.status === 'Rejected') return 'rejected'
  return null
}

function cleanReason(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : ''
  return s.length >= 3 && s.length <= 300 ? s : null
}

/** The submittedAt the admin's screen showed, so a decision only ever applies to the photo they actually saw. */
function seenAt(v: unknown): Date | null {
  const d = typeof v === 'string' || v instanceof Date ? new Date(v) : null
  return d && !isNaN(d.getTime()) ? d : null
}

/** The agent's open request (never the photo itself). */
export async function openOwnPhotoRequest(client: PrismaClient, agentDbId: string) {
  return client.agentPhotoRequest.findUnique({
    where: { openAgentId: agentDbId },
    select: { id: true, status: true, reason: true, rejectReason: true, askedAt: true, submittedAt: true },
  })
}

export async function askAgentForNewPhoto(client: PrismaClient, i: { agentDbId: string; admin: Admin; reason: unknown }): Promise<{ ok: true } | Fail> {
  const reason = cleanReason(i.reason)
  if (!reason) return { ok: false, status: 400, error: 'Say why a new photo is needed (3 to 300 characters).' }
  const agent = await client.agent.findUnique({ where: { id: i.agentDbId }, select: { id: true, name: true, agentId: true } })
  if (!agent) return { ok: false, status: 404, error: 'Agent not found' }
  const now = new Date()
  try {
    await client.$transaction(async tx => {
      const row = await tx.agentPhotoRequest.create({
        data: { agentId: agent.id, status: 'Requested', reason, openAgentId: agent.id, askedAt: now, askedBy: i.admin.name, askedById: i.admin.id ?? null },
        select: { id: true },
      })
      // notify: ownPhotoRequested
      await notify(tx, notifications.ownPhotoRequested({ id: row.id, agentId: agent.id }))
      await tx.auditLog.create({
        data: { action: 'agent_photo_requested', entity: 'AgentPhotoRequest', entityId: row.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Asked ${agent.name} (${agent.agentId}) for a new photo: ${reason}` },
      })
    })
  } catch (e) {
    // The unique openAgentId: a request is already open for this agent.
    if ((e as { code?: string })?.code === 'P2002') return { ok: false, status: 409, error: 'A new photo has already been asked for.' }
    throw e
  }
  return { ok: true }
}

/** The office withdraws an open ask (e.g. asked by mistake). The agent's current photo stays. */
export async function cancelAgentPhotoRequest(client: PrismaClient, i: { agentDbId: string; admin: Admin }): Promise<{ ok: true } | Fail> {
  const now = new Date()
  return client.$transaction(async tx => {
    const r = await tx.agentPhotoRequest.findUnique({ where: { openAgentId: i.agentDbId }, select: { id: true, agent: { select: { name: true, agentId: true } } } })
    if (!r) return { ok: false, status: 404, error: 'No new photo is being asked for.' } as const
    // notify: none — the ask just disappears from the agent's app; nothing for them to do
    const done = await tx.agentPhotoRequest.updateMany({
      where: { id: r.id, status: { in: OPEN } },
      data: { status: 'Cancelled', openAgentId: null, photoUrl: null, decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null },
    })
    if (done.count !== 1) return { ok: false, status: 409, error: DECIDED } as const
    await tx.auditLog.create({
      data: { action: 'agent_photo_request_cancelled', entity: 'AgentPhotoRequest', entityId: r.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Stopped asking ${r.agent.name} (${r.agent.agentId}) for a new photo` },
    })
    return { ok: true } as const
  })
}

/** The agent sends a photo of themselves for the open request. It waits for the office; their photo doesn't change yet. */
export async function submitOwnPhoto(client: PrismaClient, i: { agent: { id: string; name: string; agentId: string }; photoUrl: unknown }): Promise<{ ok: true } | Fail> {
  if (typeof i.photoUrl !== 'string' || !i.photoUrl) return { ok: false, status: 400, error: 'Take a photo of your face.' }
  const check = validatePhoto(i.photoUrl)
  if (!check.ok) return { ok: false, status: 400, error: check.error }
  const photoUrl = i.photoUrl
  const now = new Date()
  return client.$transaction(async tx => {
    // Own-the-data: only the agent's own open request, found by the session agent's id.
    const r = await tx.agentPhotoRequest.findUnique({ where: { openAgentId: i.agent.id }, select: { id: true } })
    if (!r) return { ok: false, status: 409, error: 'The office hasn’t asked for a new photo.' } as const
    // notify: none — submitting only queues the photo for the office; the agent is told when it's decided
    const done = await tx.agentPhotoRequest.updateMany({
      where: { id: r.id, openAgentId: i.agent.id, status: { in: OPEN } },
      data: { status: 'Pending', photoUrl, submittedAt: now, rejectReason: null },
    })
    if (done.count !== 1) return { ok: false, status: 409, error: 'The office hasn’t asked for a new photo.' } as const
    await tx.auditLog.create({
      data: { action: 'agent_photo_submitted', entity: 'AgentPhotoRequest', entityId: r.id, actorType: 'agent', actorId: i.agent.id, actorName: i.agent.name, details: `Agent ${i.agent.name} (${i.agent.agentId}) sent a new photo of themselves for checking` },
    })
    return { ok: true } as const
  })
}

export async function approveAgentPhoto(client: PrismaClient, i: { agentDbId: string; admin: Admin; seenSubmittedAt: unknown }): Promise<{ ok: true } | Fail> {
  const seen = seenAt(i.seenSubmittedAt)
  if (!seen) return { ok: false, status: 400, error: 'Open the photo before approving it.' }
  const now = new Date()
  const res = await client.$transaction(async tx => {
    const r = await tx.agentPhotoRequest.findUnique({ where: { openAgentId: i.agentDbId }, select: { id: true, status: true, submittedAt: true, photoUrl: true, agent: { select: { name: true, agentId: true } } } })
    if (!r || r.status !== 'Pending') return DECIDED
    // The photo comes from the very version the admin saw: a newer submission changes submittedAt and fails this.
    if (!r.photoUrl || r.submittedAt?.getTime() !== seen.getTime()) return CHANGED
    // notify: ownPhotoApproved
    const claimed = await tx.agentPhotoRequest.updateMany({
      where: { id: r.id, status: 'Pending', submittedAt: seen },
      data: { status: 'Approved', openAgentId: null, photoUrl: null, rejectReason: null, decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null },
    })
    if (claimed.count !== 1) return CHANGED
    await tx.agent.update({ where: { id: i.agentDbId }, data: { photoUrl: r.photoUrl } })
    await notify(tx, notifications.ownPhotoApproved({ id: r.id, agentId: i.agentDbId }))
    await tx.auditLog.create({
      data: { action: 'agent_photo_approved', entity: 'AgentPhotoRequest', entityId: r.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Approved the new photo of ${r.agent.name} (${r.agent.agentId}); it replaced their account photo` },
    })
    return null
  })
  return res ? { ok: false, status: 409, error: res } : { ok: true }
}

export async function rejectAgentPhoto(client: PrismaClient, i: { agentDbId: string; admin: Admin; reason: unknown; seenSubmittedAt: unknown }): Promise<{ ok: true } | Fail> {
  const seen = seenAt(i.seenSubmittedAt)
  if (!seen) return { ok: false, status: 400, error: 'Open the photo before rejecting it.' }
  const reason = cleanReason(i.reason)
  if (!reason) return { ok: false, status: 400, error: 'Say what’s wrong with the photo (3 to 300 characters).' }
  const now = new Date()
  const res = await client.$transaction(async tx => {
    const r = await tx.agentPhotoRequest.findUnique({ where: { openAgentId: i.agentDbId }, select: { id: true, status: true, agent: { select: { name: true, agentId: true } } } })
    if (!r || r.status !== 'Pending') return DECIDED
    // notify: ownPhotoRejected
    const claimed = await tx.agentPhotoRequest.updateMany({
      where: { id: r.id, status: 'Pending', submittedAt: seen },
      // Stays open (openAgentId kept): the agent takes another for the same request.
      data: { status: 'Rejected', photoUrl: null, rejectReason: reason, decidedAt: now, decidedBy: i.admin.name, decidedById: i.admin.id ?? null },
    })
    if (claimed.count !== 1) return CHANGED
    await notify(tx, notifications.ownPhotoRejected({ id: r.id, agentId: i.agentDbId, decidedAt: now }))
    await tx.auditLog.create({
      data: { action: 'agent_photo_rejected', entity: 'AgentPhotoRequest', entityId: r.id, actorType: i.admin.type, actorId: i.admin.id, actorName: i.admin.name, details: `Rejected the new photo of ${r.agent.name} (${r.agent.agentId}): ${reason}` },
    })
    return null
  })
  return res ? { ok: false, status: 409, error: res } : { ok: true }
}
