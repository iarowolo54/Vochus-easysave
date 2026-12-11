import { Flag } from '@/components/ui/CountrySheet'
import { getCountries, type CountryIso } from '@/lib/phone'
import { countryName, livesAbroad } from '@/lib/residence'

const isIso = (c: string): c is CountryIso => (getCountries() as string[]).includes(c)

/**
 * Flag and country for someone who lives outside Nigeria; nothing for Nigeria.
 * short: "Abroad" instead of the country, where the screen already names the country (an agent's location).
 */
export function AbroadTag({ country, short = false }: { country?: string | null; short?: boolean }) {
  if (!livesAbroad(country) || !country || !isIso(country)) return null
  return <span className="abroad-tag"><Flag iso={country} />{short ? 'Abroad' : countryName(country)}</span>
}
