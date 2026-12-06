'use client'

// Home screen: a card to the referral page — the code to share and any bonus waiting. Hidden while referral bonuses
// are off and there is nothing in the balance.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Icons } from '@/components/ui/icons'
import { formatNaira } from '@/lib/format'

type Info = { on: boolean; amount: number; code: string; balance: number }

export default function ReferralCard({ hideAmounts }: { hideAmounts: boolean }) {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    fetch('/api/customer/referral', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: Info | null) => { if (d?.code) setInfo(d) })
      .catch(() => {}) // the home screen works without it
  }, [])
  if (!info || (!info.on && info.balance <= 0)) return null
  const sub = info.balance > 0
    ? `${hideAmounts ? '₦ ••••' : formatNaira(info.balance)} referral bonus ready`
    : info.amount > 0 ? `Earn ${formatNaira(info.amount, { minor: false })} for each friend who saves` : 'Share your code with friends'
  return (
    <Link href="/customer/referral" className="ui-card ui-card-link rf-card">
      <span className="ag-radio-icon" aria-hidden="true"><Icons.gift size={20} /></span>
      <span className="ui-row-main">
        <span className="ui-row-title ui-block">Refer and earn · <span className="rf-card-code">{info.code}</span></span>
        <span className="ui-row-sub ui-block">{sub}</span>
      </span>
      <Icons.next size={20} aria-hidden="true" />
    </Link>
  )
}
