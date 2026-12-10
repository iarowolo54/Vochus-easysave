'use client'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes } from 'react'
import BottomSheet from './BottomSheet'
import { Icons } from './icons'
import { parsePhoneInput, splitStoredPhone, type CountryIso } from '@/lib/phone'
import { allCountries, PINNED_COUNTRIES } from '@/lib/phone-countries'

export type PhoneFieldProps = {
  id: string
  /** The stored form ('' allowed): 0… for Nigeria, +CC… elsewhere. */
  value: string
  /** Fires on every keystroke and country change with the stored form ('' when invalid) and the error to show. */
  onChange: (stored: string, error: string, typed: string) => void
  /** Lets each page keep its own input look. */
  inputClassName?: string
  inputStyle?: CSSProperties
  /** Extra attributes for the number input (aria-*, onBlur, autoFocus…). */
  inputProps?: Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'value' | 'onChange' | 'type' | 'className' | 'style'>
  placeholder?: string
  /** Style for the row holding the country button and the input (e.g. a bordered box around both). */
  style?: CSSProperties
}

function Flag({ iso }: { iso: CountryIso }) {
  // eslint-disable-next-line @next/next/no-img-element -- tiny static SVGs; next/image adds nothing here
  return <img className="phone-flag" src={`/flags/${iso}.svg`} width={24} height={16} alt="" loading="lazy" />
}

/** Phone number with a country picker (flag + dialling code). Nigeria is the default. */
export default function PhoneField({ id, value, onChange, inputClassName, inputStyle, inputProps, placeholder, style }: PhoneFieldProps) {
  const initial = splitStoredPhone(value)
  const [country, setCountry] = useState<CountryIso>(initial.country)
  const [national, setNational] = useState(initial.national)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  // The last stored value this field emitted: a different `value` from outside (a restored draft) re-seeds it.
  const emitted = useRef(value)

  useEffect(() => {
    if (value === emitted.current) return
    emitted.current = value
    const s = splitStoredPhone(value)
    setCountry(s.country)
    setNational(s.national)
  }, [value])

  const countries = useMemo(() => allCountries(), [])
  const current = countries.find(c => c.iso === country) ?? countries[0]
  const list = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\+/, '')
    if (!s) return countries
    return countries.filter(c => c.name.toLowerCase().includes(s) || c.iso.toLowerCase() === s || c.dial.startsWith(s))
  }, [countries, q])

  function emit(nextCountry: CountryIso, typed: string) {
    const { stored, error } = parsePhoneInput(nextCountry, typed)
    emitted.current = stored
    onChange(stored, error, typed)
  }

  function type(raw: string) {
    const typed = raw.replace(/[^\d+\s-]/g, '').slice(0, 20)
    // A pasted +CC… number moves the picker to its country.
    if (typed.trim().startsWith('+')) {
      const { stored } = parsePhoneInput(country, typed)
      if (stored) {
        const s = splitStoredPhone(stored)
        setCountry(s.country)
        setNational(s.national)
        emit(s.country, s.national)
        return
      }
    }
    setNational(typed)
    emit(country, typed)
  }

  function pick(iso: CountryIso) {
    setCountry(iso)
    setOpen(false)
    setQ('')
    emit(iso, national)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const pinnedCount = q.trim() ? 0 : PINNED_COUNTRIES.length

  return (
    <div className="phone-field" style={style}>
      <button type="button" className="phone-country" onClick={() => setOpen(true)} aria-haspopup="dialog"
        aria-label={`Country: ${current.name} (+${current.dial}). Change country`}>
        <Flag iso={current.iso} />
        <span className="phone-dial">+{current.dial}</span>
        <Icons.expand size={16} aria-hidden="true" />
      </button>
      <input ref={inputRef} id={id} className={inputClassName} style={inputStyle} type="tel" inputMode="tel" autoComplete="tel-national"
        placeholder={placeholder ?? (country === 'NG' ? '080 0000 0000' : 'Phone number')}
        value={national} onChange={e => type(e.target.value)} {...inputProps} />

      <BottomSheet open={open} onClose={() => { setOpen(false); setQ('') }} title="Choose country">
        <div className="ag-search ag-bank-search">
          <Icons.search size={20} aria-hidden="true" />
          <input className="ui-input" type="search" placeholder="Search countries or codes" aria-label="Search countries or codes"
            value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <div className="ag-bank-list" role="listbox" aria-label="Countries">
          {open && list.length === 0 && <p className="ui-note ui-note--center">No country matches “{q}”.</p>}
          {/* Built only while open: country names come from each side's Intl data, which can differ between the
              server and the browser (a hydration mismatch), and 245 hidden rows on every page is wasted work. */}
          {open && list.map((c, i) => (
            <button key={c.iso} type="button" role="option" aria-selected={c.iso === country}
              className={`ag-bank-item${i === pinnedCount && pinnedCount > 0 ? ' phone-list-break' : ''}`} onClick={() => pick(c.iso)}>
              <Flag iso={c.iso} />
              <span className="ag-bank-name">{c.name}</span>
              <span className="phone-list-dial">+{c.dial}</span>
              {c.iso === country && <Icons.check size={18} aria-hidden="true" />}
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  )
}
