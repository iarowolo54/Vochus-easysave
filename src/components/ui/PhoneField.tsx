'use client'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes } from 'react'
import CountrySheet, { Flag } from './CountrySheet'
import { Icons } from './icons'
import { parsePhoneInput, splitStoredPhone, type CountryIso } from '@/lib/phone'
import { allCountries } from '@/lib/phone-countries'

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
  /** The country the person lives in: the code follows it until they pick a code themselves (or a number from elsewhere is restored). */
  followCountry?: CountryIso
}

/** Phone number with a country picker (flag + dialling code). Nigeria is the default. */
export default function PhoneField({ id, value, onChange, inputClassName, inputStyle, inputProps, placeholder, style, followCountry }: PhoneFieldProps) {
  const initial = splitStoredPhone(value)
  const [country, setCountry] = useState<CountryIso>(initial.country)
  const [national, setNational] = useState(initial.national)
  const [open, setOpen] = useState(false)
  // Set once they choose a code themselves, or a saved number from another country is shown: stop following.
  const pickedCode = useRef(!!value && initial.country !== (followCountry ?? 'NG'))
  const inputRef = useRef<HTMLInputElement>(null)
  // The last stored value this field emitted: a different `value` from outside (a restored draft) re-seeds it.
  const emitted = useRef(value)

  useEffect(() => {
    if (value === emitted.current) return
    emitted.current = value
    const s = splitStoredPhone(value)
    if (value && s.country !== (followCountry ?? s.country)) pickedCode.current = true
    setCountry(s.country)
    setNational(s.national)
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps -- re-seed only when the value changes from outside

  useEffect(() => {
    if (!followCountry || pickedCode.current || followCountry === country) return
    setCountry(followCountry)
    if (national) emit(followCountry, national)
  }, [followCountry]) // eslint-disable-line react-hooks/exhaustive-deps -- follow only when the country they live in changes

  const current = useMemo(() => {
    const all = allCountries()
    return all.find(c => c.iso === country) ?? all[0]
  }, [country])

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
        pickedCode.current = true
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
    pickedCode.current = true
    setCountry(iso)
    setOpen(false)
    emit(iso, national)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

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

      <CountrySheet open={open} onClose={() => setOpen(false)} selected={country} onPick={pick} />
    </div>
  )
}
