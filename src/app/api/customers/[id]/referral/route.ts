import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { referralView } from '@/lib/referral-view'
import { ownCustomer } from './_own'

/** Agent's customer screen: the customer's referral code, who referred them, and their referral bonus. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownCustomer((await params).id, false)
  if (!own.ok) return own.response
  return NextResponse.json(await referralView(prisma, own.customer.id))
}
