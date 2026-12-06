// A referral sign-up link (an agent's invite carrying a referral) is open for a short time and for one sign-up only,
// so a forwarded or old link can't be used by someone else. Agents' general invite links (no referral) are unchanged.
export const REFERRAL_INVITE_HOURS = 48

export type InviteState = 'ok' | 'used' | 'expired'

export function referralInviteState(inv: { referrerId: string | null; usedAt: Date | null; createdAt: Date }, now: Date): InviteState {
  if (!inv.referrerId) return 'ok'
  if (inv.usedAt) return 'used'
  return now.getTime() >= inv.createdAt.getTime() + REFERRAL_INVITE_HOURS * 3_600_000 ? 'expired' : 'ok'
}

export function inviteClosedMessage(state: Exclude<InviteState, 'ok'>): string {
  return state === 'expired'
    ? 'This sign-up link has expired. Ask your agent to send you a new one.'
    : 'This sign-up link has already been used. If that wasn’t you, ask your agent to send you a new one.'
}
