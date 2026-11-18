// The Agent of the Month congratulations email. Both pictures go with it as attachments (src/lib/agent-award.ts).
import { emailMessage } from '@/lib/email-template'
import { displayName } from '@/lib/format'
import { monthLabel } from '@/lib/agent-award-rules'

export function winnerEmail(f: { name: string; period: string; count: number }): { subject: string; html: string } {
  const month = monthLabel(f.period)
  return emailMessage({
    subject: `You're Agent of the Month for ${month}`,
    preheader: `Congratulations! Your Star Achiever picture and certificate are attached.`,
    tone: 'success', audience: 'agent', statusLabel: 'Star Achiever',
    heading: `Congratulations, ${displayName(f.name)}!`,
    intro: `You're our Agent of the Month for ${month}: more of your customers started saving than any other agent's. Thank you for bringing your community into the Easy Save family.`,
    amount: String(f.count), amountLabel: `Customers who started saving in ${month}`,
    rows: [],
    note: 'Your Star Achiever picture and certificate are attached. Share the picture with your customers and keep the certificate.',
    routine: true,
  })
}
