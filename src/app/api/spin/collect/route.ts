import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { clientIp, spinRateLimiter, SPIN_CLAIM_LIMIT } from '@/lib/rate-limit'
import { SPIN_COOKIE } from '@/lib/spin'
import { collectGuestPrize, findSpinCustomer } from '@/lib/spin-play'

// A signed-in online customer adds the prize they won on this device before signing in to their account.
const REFUSALS = {
  not_online: { status: 403, error: 'Spin & Win is for customers who signed up online.' },
  used: { status: 409, error: 'Your account has already had its Spin & Win prize.' },
  nothing: { status: 409, error: 'There’s no prize to collect on this phone.' },
  pool_empty: { status: 410, error: 'Sorry, the prizes have all gone.' },
  blocked: { status: 403, error: 'This device can’t take part in Spin & Win. If you think this is a mistake, contact Vochus support.' },
} as const

export async function POST(req: NextRequest) {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Sign in to collect your prize.' }, { status: 401 })
  const limit = spinRateLimiter.check(`spin-collect:${clientIp(req)}`, SPIN_CLAIM_LIMIT.perIp, SPIN_CLAIM_LIMIT.windowMs)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many tries from this network. Try again later.' }, { status: 429 })
  const customer = await findSpinCustomer(prisma, session.id)
  if (!customer) return NextResponse.json({ error: 'Sign in to collect your prize.' }, { status: 401 })
  const r = await collectGuestPrize(prisma, customer, req.cookies.get(SPIN_COOKIE)?.value ?? null)
  if (!r.ok) return NextResponse.json({ error: REFUSALS[r.reason].error, code: r.reason }, { status: REFUSALS[r.reason].status })
  return NextResponse.json({ amount: r.amount })
}
