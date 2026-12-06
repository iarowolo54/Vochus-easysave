// The code that proves a cash customer received their referral bonus in cash from their agent (owner approved the
// SMS cost, 2026-12-05). Cash customers are with their agent, so it goes by SMS first; a confirmed email only if the
// text can't be sent. Stored in PasswordResetOtp (hashed, 5 tries, 10 minutes, one use) like the roll-over code,
// under a purpose that names the customer AND the amount, so a code sent for ₦300 can't pay out ₦3,000.
import { codeEmailMessage } from './email-template'
import { sendMail } from './mail'
import { sendSMS } from './kudisms'
import { issueResetCode, redeemResetCode, cancelResetCode, type ResetPurpose } from './password-reset'
import { maskTarget } from './unlock-otp'
import { codeChannels, type CodeChannel } from './plan-reopen-code'
import { formatNaira } from './format'
import { prisma } from './prisma'

const DAY_MS = 24 * 60 * 60_000
const MAX_SENDS_PER_DAY = 10
const MAX_WRONG_GUESSES_PER_DAY = 30
const ownCodes = (customerId: string, now: number) => ({ actorType: 'customer', actorId: customerId, purpose: { startsWith: `bonus_payout:${customerId}:` }, createdAt: { gt: new Date(now - DAY_MS) } })

/** Kobo in the purpose, so the code is only good for this exact amount. */
export const payoutPurpose = (customerId: string, amount: number): ResetPurpose => `bonus_payout:${customerId}:${Math.round(amount * 100)}`

type Customer = { id: string; phone: string; firstName: string; email?: string | null; emailVerifiedAt?: Date | null }
type Sender = (c: Customer, code: string, amount: number, channels: CodeChannel[]) => Promise<CodeChannel | null>

async function deliver(c: Customer, code: string, amount: number, channels: CodeChannel[]): Promise<CodeChannel | null> {
  const sum = formatNaira(amount, { minor: !Number.isInteger(amount) })
  for (const ch of channels) {
    if (ch === 'sms') {
      // sms: cash bonus payout code — owner approved 2026-12-05; cash customers get it by SMS, email only as the backup
      const sms = await sendSMS(c.phone, `Vochus Easy Save: your code to collect ${sum} referral bonus is ${code}. Valid 10 minutes. Give it to your agent only when you get the cash.`).catch(() => ({ success: false }))
      if (sms.success) return 'sms'
    } else if (c.email && c.emailVerifiedAt) {
      try {
        await sendMail({
          to: c.email,
          ...codeEmailMessage({
            subject: 'Your Vochus Easy Save code to collect your referral bonus',
            preheader: `Use this code to collect ${sum}.`,
            heading: `Hi ${c.firstName}, here is your code`,
            intro: `Your code to collect your ${sum} referral bonus from your agent is:`,
            code,
            caption: 'Valid for 10 minutes. Give it to your agent only when you get the cash.',
          }),
        })
        return 'email'
      } catch { /* nothing else to try */ }
    }
  }
  return null
}

export async function requestBonusPayoutCode(
  customer: Customer, amount: number, send: Sender = deliver, now: number = Date.now(),
): Promise<{ ok: true; resetId: string; sentTo: string } | { ok: false; reason: 'wait' | 'not_sent' }> {
  if ((await prisma.passwordResetOtp.count({ where: ownCodes(customer.id, now) })) >= MAX_SENDS_PER_DAY) return { ok: false, reason: 'wait' }
  const issued = await issueResetCode('customer', customer.id, now, payoutPurpose(customer.id, amount))
  if (!issued) return { ok: false, reason: 'wait' }
  const channels = codeChannels({ online: false, hasConfirmedEmail: !!customer.email && !!customer.emailVerifiedAt })
  const sentBy = await send(customer, issued.code, amount, channels).catch(() => null)
  if (!sentBy) {
    await cancelResetCode(issued.id)
    return { ok: false, reason: 'not_sent' }
  }
  return { ok: true, resetId: issued.resetId, sentTo: sentBy === 'email' && customer.email ? maskTarget('email', customer.email) : maskTarget('sms', customer.phone) }
}

/** True once, for the right code for this customer and this amount. */
export async function confirmBonusPayoutCode(customerId: string, amount: number, resetId: string, code: string, now: number = Date.now()): Promise<boolean> {
  if (!/^\d{6}$/.test(code) || !resetId) return false
  const guessed = await prisma.passwordResetOtp.aggregate({ where: ownCodes(customerId, now), _sum: { attempts: true } })
  if ((guessed._sum.attempts ?? 0) >= MAX_WRONG_GUESSES_PER_DAY) return false
  return (await redeemResetCode('customer', customerId, resetId, code, now, payoutPurpose(customerId, amount))) !== null
}
