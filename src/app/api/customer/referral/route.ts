import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { referralView } from '@/lib/referral-view'

/** The signed-in customer's referral code, bonus balance and history. */
export async function GET() {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const view = await referralView(prisma, session.id)
  if (!view) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Why a code wasn't counted is for staff: it can mention another customer's account.
  const { referralDropped: _dropped, ...mine } = view
  void _dropped
  return NextResponse.json(mine)
}
