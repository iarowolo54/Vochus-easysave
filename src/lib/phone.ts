import { parsePhoneNumberFromString as parseWith, getCountries as countriesWith, getCountryCallingCode as callingCodeWith, type CountryCode } from 'libphonenumber-js/core'
import metadata from 'libphonenumber-js/min/metadata'

// The core entry with the metadata passed explicitly loads the same way under Next and under tsx (the plain
// `libphonenumber-js/min` entry hands tsx a `{ default }` wrapper instead of the metadata).
const parsePhoneNumberFromString = (text: string, country?: CountryCode) =>
  country ? parseWith(text, country, metadata) : parseWith(text, metadata)
export const getCountries = (): CountryCode[] => countriesWith(metadata)
export const getCountryCallingCode = (c: CountryCode): string => String(callingCodeWith(c, metadata))

/**
 * Phone numbers are stored in exactly one form, so exact-match lookups (sign-in, reset, unlock, duplicate checks)
 * keep working:
 *   - Nigeria: `0` + 10 digits (e.g. 08091234567) — the form every existing record already has.
 *   - Everywhere else: E.164, `+` + country code + number, no spaces (e.g. +447911123456).
 * Client-safe: no server imports.
 */

/** ISO-3166 alpha-2 country code, upper case (e.g. 'NG', 'GB'). */
export type CountryIso = string

const NIGERIAN = /^0\d{10}$/
/** Shown first in the picker, in this order: Nigeria, then where most Nigerians abroad live. */
export const PINNED_COUNTRIES: CountryIso[] = ['NG', 'GB', 'US', 'CA', 'IE', 'AE', 'DE', 'ZA', 'GH']

/**
 * Normalises a Nigerian phone number to the canonical 0-prefixed form.
 * Trims, strips spaces and dashes, then folds a leading `+234` or a
 * 13-digit `234...` prefix to `0`. Anything else is returned stripped but
 * otherwise unchanged; callers are responsible for validating shape.
 */
export function normalizePhone(raw: string): string {
  const stripped = raw.trim().replace(/[\s-]/g, '')
  if (stripped.startsWith('+234')) return '0' + stripped.slice(4)
  if (/^234\d{10}$/.test(stripped)) return '0' + stripped.slice(3)
  return stripped
}

/** True for a stored Nigerian number (every record saved before international numbers existed). */
export function isNigerianPhone(stored: string): boolean {
  return NIGERIAN.test(stored)
}

function isCountry(iso: string): iso is CountryCode {
  return (getCountries() as string[]).includes(iso)
}

/** A Nigerian spelling (`0809…`, `809…`, `+234809…`, `234809…`) → `0809…`, or null. */
function asNigerian(typed: string): string | null {
  const n = normalizePhone(typed.replace(/[^\d+]/g, ''))
  if (NIGERIAN.test(n)) return n
  if (/^[1-9]\d{9}$/.test(n)) return '0' + n
  return null
}

/**
 * Turns what someone typed, with the country they picked, into the stored form.
 * `stored` is '' whenever `error` is set.
 */
export function parsePhoneInput(country: CountryIso, typed: string): { stored: string; error: string } {
  const t = typed.trim()
  if (!/\d/.test(t)) return { stored: '', error: 'Enter your phone number.' }

  // A number typed with its own +code wins over the picked country.
  const international = t.startsWith('+')
  if (country === 'NG' || (international && t.replace(/[\s-]/g, '').startsWith('+234'))) {
    const ng = asNigerian(t)
    if (ng) return { stored: ng, error: '' }
    if (!international) return { stored: '', error: 'Phone numbers have 11 digits, like 08012345678.' }
  }

  const p = international
    ? parsePhoneNumberFromString(t)
    : isCountry(country) ? parsePhoneNumberFromString(t, country) : undefined
  if (!p || !p.isValid()) return { stored: '', error: 'That number doesn’t look right for this country.' }
  if (p.countryCallingCode === '234') {
    const ng = asNigerian(String(p.nationalNumber))
    if (ng) return { stored: ng, error: '' }
  }
  return { stored: p.number, error: '' }
}

/** Any accepted spelling of a number → its stored form, or null when it isn't a valid number. */
export function canonicalPhone(raw: string): string | null {
  const r = raw.trim()
  if (!r) return null
  return parsePhoneInput('NG', r).stored || null
}

/** Splits a stored number back into the picker's country and the digits after the code (for drafts and prefill). */
export function splitStoredPhone(stored: string): { country: CountryIso; national: string } {
  if (!stored || NIGERIAN.test(stored)) return { country: 'NG', national: stored }
  if (stored.startsWith('+')) {
    const p = parsePhoneNumberFromString(stored)
    if (p) {
      // Codes shared by several countries (+44 UK/Guernsey/Jersey, +1 US/Canada/…) can't be told apart with the
      // compact metadata, so prefer the code's main country when it's one of the pinned ones.
      const main = metadata.country_calling_codes[p.countryCallingCode]?.[0]
      const country = main && PINNED_COUNTRIES.includes(main) && !(p.country && PINNED_COUNTRIES.includes(p.country)) ? main : p.country ?? main
      if (country) return { country, national: String(p.nationalNumber) }
    }
  }
  return { country: 'NG', national: stored }
}

/** How a stored number is shown: Nigerian numbers as today, others in international format (+44 7911 123456). */
export function formatPhoneForDisplay(stored: string): string {
  if (!stored || NIGERIAN.test(stored) || !stored.startsWith('+')) return stored
  return parsePhoneNumberFromString(stored)?.formatInternational() ?? stored
}

/** For sign-in/recovery lookups: the stored form when valid, else the trimmed input (which then simply finds no account). */
export function phoneForLookup(raw: string): string {
  return canonicalPhone(raw) ?? raw.trim()
}

/** Every stored spelling worth trying for what was typed: the canonical form, then the input as typed (older
 * records may hold `+234…` exactly). Use as `where: { phone: { in: phoneLookupForms(raw) } }`. */
export function phoneLookupForms(raw: string): string[] {
  return [...new Set([phoneForLookup(raw), raw.trim()])].filter(Boolean)
}
