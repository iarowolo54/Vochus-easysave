import { randomInt } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { clientIp, spinRateLimiter, SPIN_LIMIT } from '@/lib/rate-limit'
import { SPIN_COOKIE } from '@/lib/spin'
import { getSpinSettings, getWheel, spin, spinOpen } from '@/lib/spin-play'
import { activeBlock, deviceKeys, SPIN_DEVICE_HEADER } from '@/lib/spin-device'

// Public Spin & Win wheel (no sign-in). The server picks every result; the page only animates to it.
const COOKIE_DAYS = 365
const BLOCKED = 'This device can’t take part in Spin & Win. If you think this is a mistake, contact Vochus support.'

function playView(token: string | null, p: { status: string; label: string; kind: string; amount: number; heldUntil: Date | null; sliceId: string | null } | null) {
  if (!p || !token) return null
  // The sign-up link only goes back to the device that holds the play's cookie.
  const link = p.status === 'Held' ? `/customer/enroll?spin=${encodeURIComponent(token)}` : null
  return { status: p.status, label: p.label, kind: p.kind, amount: p.amount, heldUntil: p.heldUntil, sliceId: p.sliceId, link }
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SPIN_COOKIE)?.value ?? null
  const keys = deviceKeys(req.headers.get(SPIN_DEVICE_HEADER), clientIp(req))
  const [open, wheel, settings, play, block] = await Promise.all([
    spinOpen(prisma),
    getWheel(prisma),
    getSpinSettings(prisma),
    token ? prisma.spinPlay.findUnique({ where: { token }, select: { status: true, label: true, kind: true, amount: true, heldUntil: true, sliceId: true } }) : null,
    keys ? activeBlock(prisma, keys) : null,
  ])
  // Chances stay on the server: the page shows the slices, never the odds.
  return NextResponse.json({ open, slices: wheel.map(s => ({ id: s.id, label: s.label, kind: s.kind, color: s.color })), holdHours: settings.holdHours, play: playView(token, play), blocked: !!block })
}

export async function POST(req: NextRequest) {
  const limit = spinRateLimiter.check(`spin:${clientIp(req)}`, SPIN_LIMIT.perIp, SPIN_LIMIT.windowMs)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many spins from this network. Try again later.' }, { status: 429 })
  const token = req.cookies.get(SPIN_COOKIE)?.value ?? null
  // The page always sends this; a request without it didn't come from the page.
  const keys = deviceKeys(req.headers.get(SPIN_DEVICE_HEADER), clientIp(req))
  if (!keys) return NextResponse.json({ error: 'Refresh the page and try again.', code: 'no_device' }, { status: 400 })
  const r = await spin(prisma, token, randomInt(0, 1_000_000_000) / 1_000_000_000, keys)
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
