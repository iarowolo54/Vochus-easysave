// The invitation an agent sends to someone a customer referred. Pure: the caller sends it and supplies the full link.
// No code or password goes in it; the person sets those on the page the link opens.
import { emailMessage } from '@/lib/email-template'
import { displayName } from '@/lib/format'
import { REFERRAL_INVITE_HOURS } from '@/lib/referral-invite'

export function referralInviteEmail(input: { firstName: string; agentName: string; referrerFirstName: string; link: string }): { subject: string; html: string } {
  const first = displayName(input.firstName)
  const agent = displayName(input.agentName)
  const referrer = displayName(input.referrerFirstName)
  return emailMessage({
    subject: `${agent} invites you to Vochus Easy Save`,
    preheader: `${referrer} told us about you. Finish signing up in a few minutes.`,
    tone: 'success', audience: 'customer', statusLabel: '',
    heading: `Welcome, ${first}`,
    intro: `${referrer} thought you would like to save with Vochus Easy Save, so ${agent}, your agent, has invited you to open an online savings account.`,
    nextStep: 'Set a password, confirm your email and take a photo. It only takes a few minutes.',
    action: { label: 'Finish signing up', url: input.link },
    rows: [],
    note: `The link works for ${REFERRAL_INVITE_HOURS} hours and can be used once. If it runs out, ask your agent for a new one. If you were not expecting this, you can ignore this email.`,
  })
}
