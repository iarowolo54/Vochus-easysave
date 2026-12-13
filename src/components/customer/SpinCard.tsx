'use client'

// Home screen: an online customer's free Spin & Win spin, or a prize they won on this phone before signing in.
// Shows nothing while loading, on error, or when there's nothing to offer — the Home screen works without it.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Icons } from '@/components/ui/icons'
import { formatNaira } from '@/lib/format'

type Info = { show: 'spin' | 'collect' | null; amount?: number }

export default function SpinCard() {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    fetch('/api/customer/spin', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: Info | null) => setInfo(d))
      .catch(() => {})
  }, [])
  if (!info?.show) return null
  const collect = info.show === 'collect'
  return (
    <Link href="/spin" className="ui-card ui-card-link ag-ajo-home" style={{ textDecoration: 'none' }}>
      <span className="ui-row-icon" aria-hidden="true"><Icons.gift size={22} /></span>
      <span className="ui-row-main">
        <span className="ui-row-title">{collect ? `Add your ${formatNaira(info.amount ?? 0, { minor: false })} prize` : 'You have a free spin'}</span>
        <span className="ui-row-sub">{collect ? 'You won it on Spin & Win' : 'Spin & Win a cash prize'}</span>
      </span>
      <span className="ag-ajo-home-go" aria-hidden="true"><Icons.next size={20} /></span>
    </Link>
  )
}
