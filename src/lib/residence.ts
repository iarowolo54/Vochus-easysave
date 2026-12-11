// Where an account holder lives. Nigeria keeps the state + LGA rules; anywhere else records a town or city instead
// (owner, Dec 2026: Nigerians abroad can register). Client-safe.
import { validateLga, validateState } from './customer-fields'
import { getCountries, type CountryIso } from './phone'

export const MAX_CITY = 80

export type Residence = { country: CountryIso; state: string | null; lga: string | null; city: string | null }

/** English name of a country code, e.g. GB → United Kingdom (falls back to the code). */
export function countryName(iso: CountryIso): string {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(iso) ?? iso } catch { return iso }
}

/** Validates what a sign-up sent. A missing country is Nigeria, so older app builds keep working. */
export function validateResidence(input: { country?: unknown; state?: unknown; lga?: unknown; city?: unknown }):
  { ok: true; value: Residence } | { ok: false; error: string } {
  const country = typeof input.country === 'string' && input.country.trim() ? input.country.trim().toUpperCase() : 'NG'
  if (!(getCountries() as string[]).includes(country)) return { ok: false, error: 'Choose the country you live in.' }
  if (country === 'NG') {
    const st = validateState(input.state)
    if (!st.ok) return st
    const lga = validateLga(st.value, input.lga)
    if (!lga.ok) return lga
    return { ok: true, value: { country, state: st.value, lga: lga.value, city: null } }
  }
  const city = typeof input.city === 'string' ? input.city.trim().replace(/\s+/g, ' ') : ''
  if (!city) return { ok: false, error: 'Enter your town or city.' }
  if (city.length > MAX_CITY) return { ok: false, error: 'Town or city is too long.' }
  return { ok: true, value: { country, state: null, lga: null, city } }
}

/** One line for screens: "Ikeja, Lagos" in Nigeria, "London, United Kingdom" elsewhere ('' when nothing recorded). */
export function residenceLine(r: { country?: string | null; state?: string | null; lga?: string | null; city?: string | null }): string {
  const country = r.country || 'NG'
  if (country === 'NG') return [r.lga, r.state].filter(Boolean).join(', ')
  return [r.city, countryName(country)].filter(Boolean).join(', ')
}

export type ResidenceSplit = { total: number; nigeria: number; abroad: number; countries: { iso: CountryIso; name: string; count: number }[] }

/** Counts per country → Nigeria vs abroad, with the abroad countries largest first (ties by name). */
export function residenceSplit(rows: { country: string | null; count: number }[]): ResidenceSplit {
  let nigeria = 0
  const abroad = new Map<string, number>()
  for (const r of rows) {
    const c = r.country || 'NG'
    if (c === 'NG') nigeria += r.count
    else abroad.set(c, (abroad.get(c) ?? 0) + r.count)
  }
  const countries = [...abroad].map(([iso, count]) => ({ iso, name: countryName(iso), count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const abroadTotal = countries.reduce((s, c) => s + c.count, 0)
  return { total: nigeria + abroadTotal, nigeria, abroad: abroadTotal, countries }
}

/** Lives outside Nigeria (a missing country is Nigeria: everyone before Dec 2026). */
export function livesAbroad(country: string | null | undefined): boolean {
  return !!country && country !== 'NG'
}

export type WhereFilter = 'all' | 'nigeria' | 'abroad'

/** For the admin lists' "Nigeria / Abroad" switch. */
export function matchesWhere(country: string | null | undefined, where: WhereFilter): boolean {
  return where === 'all' || (where === 'abroad') === livesAbroad(country)
}
