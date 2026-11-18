// The Agent of the Month congratulations email. The Star Achiever picture shows inside it (attached with this cid),
// and the picture and the certificate both come as attachments (src/lib/agent-award-winner.ts).
import { emailMessage } from '@/lib/email-template'
import { displayName, formatNaira } from '@/lib/format'
import { emailAction } from '@/lib/email-brand'
import { monthLabel } from '@/lib/agent-award-rules'

/** The Content-ID the sent picture attachment must carry, so the email can show it. */
export const WINNER_PICTURE_CID = 'star-achiever@vochus'

/** The picture is 1080 x 1350; it shows at 340 wide, which stays sharp on a phone. */
const PICTURE = { width: 340, height: 425 }

export function winnerEmail(f: {
  name: string
  period: string
  count: number
  /** The monthly bonus credited to their commission for the same month. Leave out (or 0) when none was earned. */
  bonusCredited?: number | null
  /** Where the picture is loaded from. Leave out when sending; only a preview needs another path. */
  pictureSrc?: string
}): { subject: string; html: string } {
  const month = monthLabel(f.period)
  const name = displayName(f.name)
  const bonus = f.bonusCredited && f.bonusCredited > 0 ? f.bonusCredited : null
  return emailMessage({
    // One trophy, at the front: it renders as plain text-safe colour on every major client, and the words after it
    // still say exactly what this is. No first name: the stored name may be written surname first.
    subject: `🏆 Congratulations! You're Agent of the Month, ${month}`,
    preheader: `You brought in more new savers than any other agent. Your picture and certificate are inside.`,
    tone: 'success', audience: 'agent', statusLabel: 'Agent of the Month',
    heading: `Congratulations, ${name}!`,
    intro: `You're our Agent of the Month for ${month}. ${f.count} of your customers started saving, more than any other agent's. Thank you for bringing your community into the Easy Save family.`,
    image: { src: f.pictureSrc ?? `cid:${WINNER_PICTURE_CID}`, alt: `Star Achiever, ${name}, ${month}`, ...PICTURE },
    ...(bonus ? { amount: formatNaira(bonus), amountLabel: 'Monthly bonus, added to your commission' } : {}),
    rows: [],
    note: 'Your Star Achiever picture and your certificate are attached. Share the picture with your customers, and keep the certificate.',
    routine: true,
  })
}

/** Sent to every active agent when a month ends with no Agent of the Month. Light and encouraging, never scolding. */
export function noWinnerEmail(f: { name: string; period: string; winnerMin: number }): { subject: string; html: string } {
  const month = monthLabel(f.period)
  const name = displayName(f.name)
  const min = `${f.winnerMin} ${f.winnerMin === 1 ? 'customer' : 'customers'}`
  return emailMessage({
    subject: `Oops, no Agent of the Month for ${month}`,
    preheader: `Nobody reached the mark this time, and the race for the new month is already on.`,
    tone: 'success', audience: 'agent', statusLabel: '',
    heading: `Oops, no one won this time`,
    intro: `Hi ${name}, nobody was named Agent of the Month for ${month}. Do your best next time, the new month is already under way and the race has started.`,
    tips: {
      title: 'How to win Agent of the Month',
      items: [
        `Agent of the Month goes to the agent with the most customers who started saving in the month.`,
        `You need at least ${min} who started saving to win.`,
        `The winner gets a Star Achiever picture to share and a certificate to keep.`,
      ],
    },
    action: emailAction('Open Vochus Easy Save', '/dashboard'),
    rows: [],
    routine: true,
  })
}
