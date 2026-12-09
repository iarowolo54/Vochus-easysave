'use client'

// Home screen referral card: the bonus balance and the code to share. Hidden while referral bonuses are off and
// there is nothing in the balance.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Icons } from '@/components/ui/icons'
import { formatNaira, nairaParts } from '@/lib/format'

type Info = { on: boolean; amount: number; code: string; balance: number }

// One request per page load, however many pieces ask.
let pending: Promise<Info | null> | null = null
function loadReferral(): Promise<Info | null> {
  pending ??= fetch('/api/customer/referral', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then((d: Info | null) => (d?.code ? d : null))
    .catch(() => null) // the home screen works without it
    .finally(() => { setTimeout(() => { pending = null }, 0) })
  return pending
}

function useReferral(): Info | null {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    let live = true
    loadReferral().then(d => { if (live) setInfo(d) })
    return () => { live = false }
  }, [])
  return info && (info.on || info.balance > 0) ? info : null
}

/** Home screen referral card: the bonus balance as its own figure, then the code to share. */
export default function ReferralCard({ hideAmounts }: { hideAmounts: boolean }) {
  const info = useReferral()
  if (!info) return null
  const { whole, minor } = nairaParts(info.balance)
  return (
    <Link href="/customer/referral" className="ui-card ui-card-link rf-card" aria-label={`Referral bonus ${hideAmounts ? 'hidden' : formatNaira(info.balance)}. Your code ${info.code}. Open referrals`}>
      <span className="rf-card-top">
        <span className="ui-row-icon" aria-hidden="true"><Icons.gift size={20} /></span>
        <span className="ui-row-main">
          <span className="ui-eyebrow ui-block">Referral bonus</span>
          <span className="rf-card-amount">{hideAmounts ? '₦ ••••' : <>{whole}<span className="rf-card-minor">{minor}</span></>}</span>
        </span>
        <Icons.next size={20} aria-hidden="true" />
      </span>
      <span className="rf-card-foot">
        <span>Your code <strong className="rf-card-code">{info.code}</strong></span>
        {info.on && info.amount > 0 && <span>Earn {formatNaira(info.amount, { minor: false })} a friend</span>}
      </span>
    </Link>
  )
}
