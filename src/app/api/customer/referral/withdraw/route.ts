import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getCustomerSession } from '@/lib/customer-auth'
import { requestBonusWithdrawal } from '@/lib/bonus-wallet'

/** Online customers: ask for the referral bonus to be sent to a bank account. The office pays it by hand. */
export async function POST(req: NextRequest) {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const r = await requestBonusWithdrawal(prisma, {
    customerId: session.id, amount: Number(body?.amount), bankCode: body?.bankCode, accountNumber: body?.accountNumber, accountName: body?.accountName,
  })
  return r.ok ? NextResponse.json({ balance: r.balance }) : NextResponse.json({ error: r.error }, { status: r.status })
}
