import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { referralView } from '@/lib/referral-view'
import { ownCustomer } from './_own'

/** Agent's customer screen: the customer's referral code, who referred them, and their referral bonus (no bank details). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownCustomer((await params).id, false)
  if (!own.ok) return own.response
  const view = await referralView(prisma, own.customer.id)
  if (!view) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
  // The agent never needs the customer's bank details: no saved account, no account numbers on waiting withdrawals.
  const { lastBank: _bank, waiting, ...rest } = view
  void _bank
  return NextResponse.json({ ...rest, lastBank: null, waiting: waiting.map(w => ({ ref: w.ref, amount: w.amount, requestedAt: w.requestedAt, bank: '' })) })
}
