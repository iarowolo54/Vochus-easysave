// Whose referral code is this, and may this agent use it? A code only works for the same agent's active customers
// (owner's rule, 2026-12-05): another agent's customer's code is refused, not quietly moved across.
import type { PrismaClient } from '@prisma/client'
import { normalizePhone } from '@/lib/phone'
import { normalizeReferralCode } from '@/lib/referral-code'

export type ReferrerFacts = { id: string; agentId: string; status: string; phone: string; firstName: string; lastName: string; type: string }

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

export const REFERRER_SELECT = { id: true, agentId: true, status: true, phone: true, firstName: true, lastName: true, type: true } as const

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
