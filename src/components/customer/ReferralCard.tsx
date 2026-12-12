'use client'

// Home screen referral: the bonus balance as the bottom row of the balance card (ReferralBalanceRow), and a
// standalone card (default export) for when there is no balance card, i.e. after a plan has ended. Both are
// hidden while referral bonuses are off and there is nothing in the balance.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Icons } from '@/components/ui/icons'
import { formatNaira } from '@/lib/format'

type Info = { on: boolean; amount: number; code: string; balance: number; entries?: { type: string }[] }
/** A Spin & Win prize shares the bonus balance, so it isn't only a referral bonus then. */
const balanceTitle = (i: Info) => (i.entries?.some(e => e.type === 'spin_prize') ? 'Bonus balance' : 'Referral bonus')

function useReferral(): Info | null {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    fetch('/api/customer/referral', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: Info | null) => { if (d?.code) setInfo(d) })
      .catch(() => {}) // the home screen works without it
  }, [])
  if (!info || (!info.on && info.balance <= 0)) return null
  return info
}

/** The last row of the balance card: referral bonus balance and a way to the referral page, where the link is shared. */
export function ReferralBalanceRow({ hideAmounts }: { hideAmounts: boolean }) {
  const info = useReferral()
  if (!info) return null
  return (
    <Link href="/customer/referral" className="rf-row">
      <Icons.gift size={20} className="rf-row-icon" aria-hidden="true" />
      <span className="rf-row-main">
        <span className="rf-row-title">{balanceTitle(info)}</span>
        <span className="rf-row-sub">Share your link</span>
      </span>
      <span className="rf-row-amount">{hideAmounts ? '₦ ••••' : formatNaira(info.balance)}</span>
      <Icons.next size={20} className="rf-row-chev" aria-hidden="true" />
    </Link>
  )
}

export default function ReferralCard({ hideAmounts }: { hideAmounts: boolean }) {
  const info = useReferral()
  if (!info) return null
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
