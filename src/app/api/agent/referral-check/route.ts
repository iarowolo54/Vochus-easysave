import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { findReferrer, shortName } from '@/lib/referral'
import { requireAgent } from '@/app/api/customers/requests/_agent'

/** Enrol form: is this referral code usable by the signed-in agent? Returns only "Ada O." when it is. */
export async function GET(req: NextRequest) {
  const guard = await requireAgent()
  if (!guard.ok) return guard.response
  const url = new URL(req.url)
  const found = await findReferrer(prisma, url.searchParams.get('code'), { agentId: guard.agent.id, newPhone: url.searchParams.get('phone') || undefined })
  if (!found.ok) return NextResponse.json({ ok: false, error: found.error })
  return NextResponse.json({ ok: true, name: shortName(found.referrer) })
}
