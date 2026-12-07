// Agent-emailed referral sign-up links (an invite carrying a referral) were open for 48 hours and one sign-up only.
// Agents no longer send them (owner, 2026-12-07: online customers share their own link, src/lib/referral.ts); this
// stays so links already sent keep the same rule until they run out. Agents' general invite links are unchanged.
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
