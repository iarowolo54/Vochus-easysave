// Whose referral code is this, and may this agent use it? A code only works for the same agent's active customers
// (owner's rule, 2026-12-05): another agent's customer's code is refused, not quietly moved across.
import type { PrismaClient } from '@prisma/client'
import { normalizePhone } from '@/lib/phone'
import { normalizeReferralCode } from '@/lib/referral-code'

export type ReferrerFacts = { id: string; agentId: string; status: string; phone: string; firstName: string; lastName: string; type: string; email?: string | null }

export const NO_SUCH_CODE = 'No customer has this code. Check it and try again.'
export const OTHER_AGENT = 'This code belongs to a customer of another agent.'
export const NOT_ACTIVE = 'This customer’s account isn’t active, so their code can’t be used.'
export const OWN_CODE = 'You can’t use your own code.'

/** Why this referrer can't be used here, or null when they can. */
export function referrerError(r: ReferrerFacts | null, ctx: { agentId: string; newPhone?: string }): string | null {
  if (!r) return NO_SUCH_CODE
  if (r.agentId !== ctx.agentId) return OTHER_AGENT
  if (r.status !== 'Active') return NOT_ACTIVE
  if (ctx.newPhone && normalizePhone(ctx.newPhone) === normalizePhone(r.phone)) return OWN_CODE
  return null
}

export const REFERRER_SELECT = { id: true, agentId: true, status: true, phone: true, firstName: true, lastName: true, type: true, email: true } as const

export async function findReferrer(
  client: Pick<PrismaClient, 'customer'>, rawCode: unknown, ctx: { agentId: string; newPhone?: string },
): Promise<{ ok: true; referrer: ReferrerFacts } | { ok: false; error: string }> {
  const code = normalizeReferralCode(rawCode)
  const referrer = code ? await client.customer.findUnique({ where: { referralCode: code }, select: REFERRER_SELECT }) : null
  const error = referrerError(referrer, ctx)
  return error || !referrer ? { ok: false, error: error ?? NO_SUCH_CODE } : { ok: true, referrer }
}

/** "Ada O." — all an agent screen needs to confirm who referred. */
export const shortName = (r: { firstName: string; lastName: string }) => `${r.firstName} ${r.lastName.trim().charAt(0)}.`.trim()

/**
 * At approval / sign-up, the code is checked again: the referrer may have moved agent or closed since. A referral
 * that no longer holds is dropped (the reason is saved on the customer as referralDropped); the new customer is still created.
 * `referrer` is null when no code was given.
 */
export function referralOnApproval(referrer: ReferrerFacts | null, r: { agentId: string; phone: string }): { referredBy: string | null; dropped: string | null } {
  if (!referrer) return { referredBy: null, dropped: null }
  const reason = referrerError(referrer, { agentId: r.agentId, newPhone: r.phone })
  return reason ? { referredBy: null, dropped: droppedNote(referrer, reason) } : { referredBy: referrer.id, dropped: null }
}

/** The sentence saved on the new customer (Customer.referralDropped) and shown to the agent and the office. */
function droppedNote(referrer: ReferrerFacts, reason: string): string {
  const who = shortName(referrer)
  const what = reason === OTHER_AGENT ? `${who} had moved to another agent by the time this account was opened.`
    : reason === NOT_ACTIVE ? `${who}’s account was not active by the time this account was opened.`
    : reason === OWN_CODE ? 'the code belongs to the same person (same phone number).'
    : reason
  return `Referral not counted: ${what}`
}

/** The optional referralCode on an agent's form: absent/blank → no referrer; otherwise it must pass the check. */
export async function referrerIdFromBody(
  client: Pick<PrismaClient, 'customer'>, body: unknown, ctx: { agentId: string; newPhone: string },
): Promise<{ ok: true; referrerId: string | null } | { ok: false; error: string }> {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).referralCode : undefined
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return { ok: true, referrerId: null }
  const found = await findReferrer(client, raw, ctx)
  return found.ok ? { ok: true, referrerId: found.referrer.id } : found
}

// ── An online customer's own sign-up link (owner, 2026-12-07) ────────────────────────────────────────────────────
// One link per customer, usable by anyone, any number of times. It carries only their code: the agent is read from
// the customer at the moment a friend signs up, so it follows them if they move and can't be edited to point elsewhere.

export const LINK_CLOSED = 'This link is no longer active. Ask the person who sent it for a new one, or contact Vochus.'
export const OWN_LINK = 'You can’t sign up with your own link.'

export { referralLinkPath } from '@/components/ReferralShared'

/** Why a friend can't sign up through this customer's link, or null when they can. `agentActive`: the referrer's agent. */
export function linkReferrerError(
  r: ReferrerFacts | null, agentActive: boolean, friend?: { phone?: string; email?: string },
): string | null {
  if (!r || r.type !== 'online' || r.status !== 'Active' || !agentActive) return LINK_CLOSED
  if (friend?.phone && normalizePhone(friend.phone) === normalizePhone(r.phone)) return OWN_LINK
  const mail = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()
  if (friend?.email && r.email && mail(friend.email) === mail(r.email)) return OWN_LINK
  return null
}
