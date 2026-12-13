import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { SPIN_COOKIE } from '@/lib/spin'
import { canSpinAsCustomer, collectablePlay, findSpinCustomer, spinOpen } from '@/lib/spin-play'

// Home card: does this online customer have a free spin, or a prize won on this phone before signing in to collect?
export async function GET(req: NextRequest) {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const customer = await findSpinCustomer(prisma, session.id)
  if (!customer || !canSpinAsCustomer(customer)) return NextResponse.json({ show: null })
  if (await prisma.spinPlay.findFirst({ where: { customerId: customer.id, status: { not: 'Again' } }, select: { id: true } })) {
    return NextResponse.json({ show: null })
  }
  const guest = await collectablePlay(prisma, req.cookies.get(SPIN_COOKIE)?.value ?? null, customer.email)
  if (guest) return NextResponse.json({ show: 'collect', amount: guest.amount })
  return NextResponse.json({ show: (await spinOpen(prisma)) ? 'spin' : null })
}
