// The email a Spin & Win winner gets. They are not a customer yet: the prize is held for them
// until `heldUntil`, and signing up through the link claims it. The link carries the claim token,
// so the token only ever appears inside the button, never in visible text.
import { formatNaira } from '@/lib/format'
import { emailAction } from '@/lib/email-brand'
import { emailMessage } from '@/lib/email-template'

/** Monday 14 December, 9:30 pm (Nigeria time). Labelled, because customers can now live abroad. */
export function spinDeadline(d: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos',
    }).formatToParts(d).map(p => [p.type, p.value]),
  )
  return `${parts.weekday} ${parts.day} ${parts.month}, ${parts.hour}:${parts.minute} ${String(parts.dayPeriod).toLowerCase()} (Nigeria time)`
}

export function spinClaimEmail(f: { amount: number; path: string; heldUntil: Date }): ReturnType<typeof emailMessage> {
  const prize = formatNaira(f.amount, { minor: false })
  const deadline = spinDeadline(f.heldUntil)
  const action = emailAction('Sign up and claim', f.path)
  return emailMessage({
    subject: `Claim your ${prize} Spin & Win prize`,
    preheader: `It is held for you until ${deadline}.`,
    tone: 'success',
    statusLabel: '',
    heading: 'You won on the wheel',
    intro: `Congratulations. Your prize is ${prize}. To claim it, sign up for Vochus Easy Save by ${deadline}.`,
    amount: prize,
    amountLabel: 'Your prize',
    nextStep: 'Once you have signed up, the prize is yours, and you can send it to your bank straight away.',
    action,
    rows: [],
    note: action
      ? 'If you did not spin the wheel, you can ignore this email.'
      : 'If you did not spin the wheel, you can ignore this email. The sign-up link is missing from this message, so please reply and we will send it again.',
    audience: 'customer',
  })
}
