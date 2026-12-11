'use client'
import { useMemo, useState, type CSSProperties } from 'react'
import CountrySheet, { Flag } from './CountrySheet'
import { Icons } from './icons'
import type { CountryIso } from '@/lib/phone'
import { allCountries } from '@/lib/phone-countries'

type Props = {
  id: string
  value: CountryIso
  onChange: (iso: CountryIso) => void
  className?: string
  style?: CSSProperties
}

/** "Country you live in": a button showing the flag and name that opens the searchable list. */
export default function CountryField({ id, value, onChange, className, style }: Props) {
  const [open, setOpen] = useState(false)
  const name = useMemo(() => allCountries().find(c => c.iso === value)?.name ?? value, [value])
  return (
    <>
      <button id={id} type="button" className={`country-field${className ? ' ' + className : ''}`} style={style}
        onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Flag iso={value} />
        <span className="country-field-name">{name}</span>
        <Icons.expand size={16} aria-hidden="true" />
      </button>
      <CountrySheet open={open} onClose={() => setOpen(false)} selected={value} showDial={false} title="Country you live in"
        onPick={iso => { setOpen(false); onChange(iso) }} />
    </>
  )
}
