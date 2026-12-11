'use client'
import { useMemo, useState } from 'react'
import BottomSheet from './BottomSheet'
import { Icons } from './icons'
import type { CountryIso } from '@/lib/phone'
import { allCountries, PINNED_COUNTRIES } from '@/lib/phone-countries'

export function Flag({ iso }: { iso: CountryIso }) {
  // eslint-disable-next-line @next/next/no-img-element -- tiny static SVGs; next/image adds nothing here
  return <img className="phone-flag" src={`/flags/${iso}.svg`} width={24} height={16} alt="" loading="lazy" />
}

type Props = {
  open: boolean
  onClose: () => void
  selected: CountryIso
  onPick: (iso: CountryIso) => void
  /** Show the dialling code on each row (the phone picker) or not (where someone lives). */
  showDial?: boolean
  title?: string
}

/** Searchable country list in a sheet: pinned countries first, then A–Z. Shared by PhoneField and CountryField. */
export default function CountrySheet({ open, onClose, selected, onPick, showDial = true, title = 'Choose country' }: Props) {
  const [q, setQ] = useState('')
  const countries = useMemo(() => allCountries(), [])
  const list = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\+/, '')
    if (!s) return countries
    return countries.filter(c => c.name.toLowerCase().includes(s) || c.iso.toLowerCase() === s || (showDial && c.dial.startsWith(s)))
  }, [countries, q, showDial])
  const pinnedCount = q.trim() ? 0 : PINNED_COUNTRIES.length
  const close = () => { setQ(''); onClose() }

  return (
    <BottomSheet open={open} onClose={close} title={title}>
      <div className="ag-search ag-bank-search">
        <Icons.search size={20} aria-hidden="true" />
        <input className="ui-input" type="search" placeholder={showDial ? 'Search countries or codes' : 'Search countries'}
          aria-label={showDial ? 'Search countries or codes' : 'Search countries'} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <div className="ag-bank-list" role="listbox" aria-label="Countries">
        {open && list.length === 0 && <p className="ui-note ui-note--center">No country matches “{q}”.</p>}
        {/* Built only while open: country names come from each side's Intl data, which can differ between the
            server and the browser (a hydration mismatch), and 245 hidden rows on every page is wasted work. */}
        {open && list.map((c, i) => (
          <button key={c.iso} type="button" role="option" aria-selected={c.iso === selected}
            className={`ag-bank-item${i === pinnedCount && pinnedCount > 0 ? ' phone-list-break' : ''}`}
            onClick={() => { setQ(''); onPick(c.iso) }}>
            <Flag iso={c.iso} />
            <span className="ag-bank-name">{c.name}</span>
            {showDial && <span className="phone-list-dial">+{c.dial}</span>}
            {c.iso === selected && <Icons.check size={18} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}
