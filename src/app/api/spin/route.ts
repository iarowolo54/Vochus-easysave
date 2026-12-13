import { randomInt } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { clientIp, spinRateLimiter, SPIN_LIMIT } from '@/lib/rate-limit'
import { SPIN_COOKIE } from '@/lib/spin'
import {
  canSpinAsCustomer, collectablePlay, findSpinCustomer, getSpinSettings, getWheel, spin, spinAsCustomer, spinOpen,
} from '@/lib/spin-play'
import { activeBlock, deviceKeys, SPIN_DEVICE_HEADER } from '@/lib/spin-device'

// Spin & Win wheel. Public for people new to Vochus; a signed-in online customer spins on their own account and a win
// goes straight into it. The server picks every result; the page only animates to it.
const COOKIE_DAYS = 365
const BLOCKED = 'This device can’t take part in Spin & Win. If you think this is a mistake, contact Vochus support.'

type PlayRow = { status: string; label: string; kind: string; amount: number; heldUntil: Date | null; sliceId: string | null }
const PLAY_SELECT = { status: true, label: true, kind: true, amount: true, heldUntil: true, sliceId: true } as const

function playView(token: string | null, p: PlayRow | null) {
  if (!p) return null
  // The sign-up link only goes back to the device that holds the play's cookie.
  const link = p.status === 'Held' && token ? `/customer/enroll?spin=${encodeURIComponent(token)}` : null
  return { status: p.status, label: p.label, kind: p.kind, amount: p.amount, heldUntil: p.heldUntil, sliceId: p.sliceId, link }
}

/** The signed-in customer, if any. A customer who isn't allowed in (cash saver) still gets `eligible: false`. */
async function signedIn() {
  const session = await getCustomerSession()
  return session ? findSpinCustomer(prisma, session.id) : null
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SPIN_COOKIE)?.value ?? null
  const keys = deviceKeys(req.headers.get(SPIN_DEVICE_HEADER), clientIp(req))
  const [open, wheel, settings, customer, block] = await Promise.all([
    spinOpen(prisma), getWheel(prisma), getSpinSettings(prisma), signedIn(), keys ? activeBlock(prisma, keys) : null,
  ])
  let play: ReturnType<typeof playView> = null
  let collect = false
  let me: { firstName: string; eligible: boolean } | null = null
  if (customer) {
    me = { firstName: customer.firstName, eligible: canSpinAsCustomer(customer) }
    const own = await prisma.spinPlay.findUnique({ where: { customerId: customer.id }, select: PLAY_SELECT })
    if (own) play = playView(null, own)
    else if (me.eligible) {
      const guest = await collectablePlay(prisma, token, customer.email)
      if (guest) { play = playView(null, guest); collect = true }
    }
  } else if (token) {
    play = playView(token, await prisma.spinPlay.findUnique({ where: { token }, select: PLAY_SELECT }))
  }
  // Chances stay on the server: the page shows the slices, never the odds.
  return NextResponse.json({
    open, slices: wheel.map(s => ({ id: s.id, label: s.label, kind: s.kind, color: s.color })), holdHours: settings.holdHours,
    play, blocked: !!block, me, collect,
  })
}

const CUSTOMER_REFUSALS = {
  used: { status: 409, error: 'You have already used your spin.' },
  closed: { status: 409, error: 'Spin & Win is closed right now.' },
  not_online: { status: 403, error: 'Spin & Win is for customers who signed up online.' },
  device_used: { status: 409, error: 'This phone has already been used for Spin & Win. It’s one spin per phone.' },
  collect_first: { status: 409, error: 'You already won a prize on this phone. Add it to your account.' },
  blocked: { status: 403, error: BLOCKED },
} as const

export async function POST(req: NextRequest) {
  const limit = spinRateLimiter.check(`spin:${clientIp(req)}`, SPIN_LIMIT.perIp, SPIN_LIMIT.windowMs)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many spins from this network. Try again later.' }, { status: 429 })
  const token = req.cookies.get(SPIN_COOKIE)?.value ?? null
  // The page always sends this; a request without it didn't come from the page.
  const keys = deviceKeys(req.headers.get(SPIN_DEVICE_HEADER), clientIp(req))
  if (!keys) return NextResponse.json({ error: 'Refresh the page and try again.', code: 'no_device' }, { status: 400 })
  const rand = randomInt(0, 1_000_000_000) / 1_000_000_000

  const customer = await signedIn()
  if (customer) {
    const r = await spinAsCustomer(prisma, customer, rand, keys, token)
    if (!r.ok) {
      const f = CUSTOMER_REFUSALS[r.reason]
      return NextResponse.json({ error: f.error, code: r.reason }, { status: f.status })
    }
    return NextResponse.json({ sliceId: r.sliceId, label: r.label, kind: r.kind, amount: r.amount, status: r.status })
  }

  const r = await spin(prisma, token, rand, keys)
  if (!r.ok && r.reason === 'blocked') return NextResponse.json({ error: BLOCKED, code: 'blocked' }, { status: 403 })
  if (!r.ok) {
    return NextResponse.json(
      { error: r.reason === 'used' ? 'You have already used your spin.' : 'Spin & Win is closed right now.', code: r.reason },
      { status: 409 },
    )
  }
  const res = NextResponse.json({ sliceId: r.sliceId, label: r.label, kind: r.kind, amount: r.amount, status: r.status })
  res.cookies.set({
    name: SPIN_COOKIE, value: r.token, httpOnly: true, sameSite: 'lax', path: '/',
    secure: process.env.NODE_ENV === 'production', maxAge: COOKIE_DAYS * 86_400,
  })
  return res
}
