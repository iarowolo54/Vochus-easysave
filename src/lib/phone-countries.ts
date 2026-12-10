import { getCountries, getCountryCallingCode, PINNED_COUNTRIES, type CountryIso } from './phone'

export { PINNED_COUNTRIES }

export type PhoneCountry = { iso: CountryIso; name: string; dial: string }

let cache: PhoneCountry[] | null = null

/** Every country the number checker knows: pinned first, then A–Z by English name. */
export function allCountries(): PhoneCountry[] {
  if (cache) return cache
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  const all = getCountries().map(iso => ({ iso: iso as CountryIso, name: names.of(iso) ?? iso, dial: getCountryCallingCode(iso) }))
  const pinned = PINNED_COUNTRIES.map(iso => all.find(c => c.iso === iso)).filter((c): c is PhoneCountry => !!c)
  const rest = all.filter(c => !PINNED_COUNTRIES.includes(c.iso)).sort((a, b) => a.name.localeCompare(b.name))
  cache = [...pinned, ...rest]
  return cache
}
