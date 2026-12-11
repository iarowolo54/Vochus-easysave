// Small rules for bulk sends, kept pure so they can be tested without the database.
import type { BulkFilters } from '@/lib/bulk-audience'

export type BulkStatus = 'Scheduled' | 'Sending' | 'Stopped' | 'Done' | 'NotSent' | 'Cancelled'
export const EDIT_CUTOFF_MS = 60_000

/** A scheduled send can be changed or cancelled until a minute before it goes; after that the cron may have it. */
export function canEdit(m: { status: string; scheduledAt: Date }, now: Date): boolean {
  return m.status === 'Scheduled' && m.scheduledAt.getTime() > now.getTime() + EDIT_CUTOFF_MS
}

/** 21:00 to 07:00 Lagos time (UTC+1 all year). A warning, never a block. */
export function isNight(at: Date): boolean {
  const h = (at.getUTCHours() + 1) % 24
  return h >= 21 || h < 7
}

const LABEL = { cash: 'cash customers', online: 'online customers', agents: 'agents' } as const
const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Who a send is for, in a line: "Cash customers of 2 agents in Lagos, active". */
export function bulkSummary(f: BulkFilters): string {
  const picked = f.pickedCustomerIds.length + f.pickedAgentIds.length
  if (!f.groups.length) return `${plural(picked, 'person', 'people')} picked by hand`
  let s = joinAnd(f.groups.map(g => LABEL[g]))
  if (f.agentIds.length) s += ` of ${plural(f.agentIds.length, 'agent', 'agents')}`
  const places = [...f.states, ...f.lgas]
  if (places.length) s += ` in ${places.join(', ')}`
  if (f.where === 'nigeria') s += ' living in Nigeria'
  if (f.where === 'abroad') s += ' living abroad'
  if (f.noSavingDays) s += ` with no savings in ${f.noSavingDays} days`
  if (f.status === 'active') s += ', active'
  if (f.status === 'notActive') s += ', not active'
  if (picked) s += `, plus ${picked} picked by hand`
  return cap(s)
}

/** A phone or email shown to staff who can view sends but not send them: enough to recognise, not to copy. */
export function maskContact(to: string): string {
  const at = to.indexOf('@')
  if (at > 0) return `${to[0]}***${to.slice(at)}`
  if (to.length < 8) return '***'
  return `${to.slice(0, 4)}****${to.slice(-3)}`
}

/** Free text (a gateway or mail-server error) with any email address or long number in it masked the same way. */
export function maskText(text: string | null): string | null {
  if (text === null) return null
  return text
    .replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g, m => maskContact(m))
    .replace(/\+?\d[\d\s-]{6,}\d/g, m => maskContact(m.replace(/[\s-]/g, '')))
}
