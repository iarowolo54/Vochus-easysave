import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendMail } from '@/lib/mail'
import { clientIp, spinRateLimiter, SPIN_CLAIM_LIMIT, SPIN_HOLD_LIMIT } from '@/lib/rate-limit'
import { normalizeEmail } from '@/lib/email'
import { SPIN_COOKIE } from '@/lib/spin'
import { holdPrize } from '@/lib/spin-play'
import { spinClaimEmail } from '@/lib/spin-email'

// The winner gives their email: the prize is held for them and the sign-up link is shown and emailed.
const MESSAGES = {
  not_won: 'There’s no prize to claim on this device.',
  already_held: 'Your prize is already waiting for you. Use the sign-up link.',
  pool_empty: 'Sorry, the prizes have all gone.',
  email_taken: 'This email already has a Vochus account. Sign in and add the prize to it.',
  email_used: 'This email has already claimed a prize.',
  blocked: 'This device can’t take part in Spin & Win. If you think this is a mistake, contact Vochus support.',
} as const

export async function POST(req: NextRequest) {
  const limit = spinRateLimiter.check(`spin-claim:${clientIp(req)}`, SPIN_CLAIM_LIMIT.perIp, SPIN_CLAIM_LIMIT.windowMs)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many tries from this network. Try again later.' }, { status: 429 })
  const token = req.cookies.get(SPIN_COOKIE)?.value
  if (!token) return NextResponse.json({ error: MESSAGES.not_won, code: 'not_won' }, { status: 400 })
  const body = (await req.json().catch(() => null)) as { email?: unknown } | null
  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })

  // Only holds that went through count, so nobody can use up someone else's email (or network) with failed tries.
  const ipKey = `spin-hold-ip:${clientIp(req)}`
  const emailKey = `spin-hold-email:${normalizeEmail(email)}`
  if (!spinRateLimiter.peek(ipKey, SPIN_HOLD_LIMIT.perIp, SPIN_HOLD_LIMIT.windowMs)
    || !spinRateLimiter.peek(emailKey, SPIN_HOLD_LIMIT.perEmail, SPIN_HOLD_LIMIT.windowMs)) {
    return NextResponse.json({ error: 'Too many prizes claimed from here today. Try again tomorrow.' }, { status: 429 })
  }
  const r = await holdPrize(prisma, token, email, new Date())
  if (!r.ok) return NextResponse.json({ error: MESSAGES[r.reason], code: r.reason }, { status: r.reason === 'pool_empty' ? 410 : r.reason === 'blocked' ? 403 : 409 })
  spinRateLimiter.check(ipKey, SPIN_HOLD_LIMIT.perIp, SPIN_HOLD_LIMIT.windowMs)
  spinRateLimiter.check(emailKey, SPIN_HOLD_LIMIT.perEmail, SPIN_HOLD_LIMIT.windowMs)

  const path = `/customer/enroll?spin=${encodeURIComponent(token)}`
  sendMail({ to: email, ...spinClaimEmail({ amount: r.amount, path, heldUntil: r.heldUntil }) }).catch(() => {})
  return NextResponse.json({ link: path, amount: r.amount, heldUntil: r.heldUntil })
}
