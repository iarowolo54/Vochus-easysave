import { NextRequest, NextResponse } from 'next/server'
import { money } from '@/lib/money'
import { bonusDebitAllowed } from '@/lib/bonus-wallet'
import { requestBonusPayoutCode } from '@/lib/bonus-payout-code'
import { ownCustomer } from '../_own'

/** Paying a cash customer their referral bonus: send them the code that confirms they got the cash. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownCustomer((await params).id, true)
  if (!own.ok) return own.response
  const body = (await req.json().catch(() => null)) as { amount?: unknown } | null
  const amount = money(Number(body?.amount))
  const bad = bonusDebitAllowed(own.customer.walletBalance, amount)
  if (bad) return NextResponse.json({ error: bad.replace('You have', 'They have').replace('your referral', 'their referral') }, { status: 400 })
  const r = await requestBonusPayoutCode(own.customer, amount)
  if (!r.ok) {
    return NextResponse.json({ error: r.reason === 'wait' ? 'A code was just sent. Wait a minute before asking for another.' : 'We couldn’t send the code. Try again in a moment.' }, { status: r.reason === 'wait' ? 429 : 502 })
  }
  return NextResponse.json({ resetId: r.resetId, sentTo: r.sentTo })
}
