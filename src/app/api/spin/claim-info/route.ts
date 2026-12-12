import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { clientIp, spinRateLimiter, SPIN_CLAIM_LIMIT } from '@/lib/rate-limit'
import { getSpinSettings } from '@/lib/spin-play'

// For the sign-up page opened from a claim link: the prize, the locked email and the deadline.
export async function GET(req: NextRequest) {
  const limit = spinRateLimiter.check(`spin-info:${clientIp(req)}`, SPIN_CLAIM_LIMIT.perIp * 3, SPIN_CLAIM_LIMIT.windowMs)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many tries. Try again later.' }, { status: 429 })
  const token = req.nextUrl.searchParams.get('token') ?? ''
  const play = token ? await prisma.spinPlay.findUnique({ where: { token }, select: { status: true, email: true, amount: true, heldUntil: true } }) : null
  if (!play || play.status !== 'Held' || !play.heldUntil || play.heldUntil <= new Date()) {
    return NextResponse.json({ error: 'This prize link has run out or has already been used.', code: play?.status === 'Claimed' ? 'claimed' : 'expired' }, { status: 410 })
  }
  const settings = await getSpinSettings(prisma)
  const agent = await prisma.agent.findFirst({ where: { agentId: settings.houseAgentCode }, select: { name: true } })
  return NextResponse.json({ email: play.email, amount: play.amount, heldUntil: play.heldUntil, agentName: agent?.name ?? null })
}
