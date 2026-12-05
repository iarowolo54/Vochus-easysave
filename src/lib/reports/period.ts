// Report periods in Africa/Lagos (a fixed UTC+1). Pure: no Prisma, no framework.
import { lagosKey } from '@/lib/cash-periods'

/** 'YYYY-MM-DD' in Lagos. */
export type DayKey = string
export type Range = { from: DayKey; to: DayKey; start: Date; end: Date /* exclusive */; days: number }
export type Preset = 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month'

export const MAX_RANGE_DAYS = 366
const DAY_MS = 86_400_000
const WAT_OFFSET_MS = 3_600_000
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function parts(key: DayKey): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!m) throw new RangeError(`Not a date: ${key}`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) throw new RangeError(`Not a date: ${key}`)
  return [y, mo, d]
}

/** Midnight at the start of a Lagos day, as an instant. */
function startOf(key: DayKey): Date {
  const [y, m, d] = parts(key)
  return new Date(Date.UTC(y, m - 1, d) - WAT_OFFSET_MS)
}

export function addDays(key: DayKey, n: number): DayKey {
  const [y, m, d] = parts(key)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** 0 = Sunday … 6 = Saturday. */
function weekday(key: DayKey): number {
  const [y, m, d] = parts(key)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function lastOfMonth(y: number, m: number): DayKey {
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export function rangeOf(from: DayKey, to: DayKey): Range {
  const start = startOf(from)
  const end = startOf(addDays(to, 1))
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS)
  if (days < 1) throw new RangeError('The end date is before the start date')
  if (days > MAX_RANGE_DAYS) throw new RangeError(`A report can cover at most ${MAX_RANGE_DAYS} days`)
  return { from, to, start, end, days }
}

export function presetRange(p: Preset, now: Date): Range {
  const today = lagosKey(now)
  const monday = addDays(today, -((weekday(today) + 6) % 7))
  const [y, m] = parts(today)
  switch (p) {
    case 'today': return rangeOf(today, today)
    case 'yesterday': { const k = addDays(today, -1); return rangeOf(k, k) }
    case 'this-week': return rangeOf(monday, today)
    case 'last-week': return rangeOf(addDays(monday, -7), addDays(monday, -1))
    case 'this-month': return rangeOf(`${today.slice(0, 7)}-01`, today)
    case 'last-month': {
      const first = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10)
      return rangeOf(first, lastOfMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7))))
    }
  }
}

function isWholeMonth(r: Range): boolean {
  const [y, m, d] = parts(r.from)
  return d === 1 && r.to === lastOfMonth(y, m)
}

/** Same length, ending the day before; a whole calendar month compares with the whole month before. */
export function previousRange(r: Range): Range {
  if (isWholeMonth(r)) {
    const [y, m] = parts(r.from)
    const first = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10)
    return rangeOf(first, lastOfMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7))))
  }
  return rangeOf(addDays(r.from, -r.days), addDays(r.from, -1))
}

export function dayKeysOf(r: Range): DayKey[] {
  return Array.from({ length: r.days }, (_, i) => addDays(r.from, i))
}

/** Monday to Saturday. */
export function workingDays(r: Range): number {
  return dayKeysOf(r).filter((k) => weekday(k) !== 0).length
}

export function isSunday(key: DayKey): boolean {
  return weekday(key) === 0
}

export function isWholeWeek(r: Range): boolean {
  return r.days === 7 && weekday(r.from) === 1
}

export { isWholeMonth }

export function longDay(key: DayKey): string {
  const [y, m, d] = parts(key)
  return `${WEEKDAYS[weekday(key)]}, ${d} ${MONTHS[m - 1]} ${y}`
}

export function periodLabel(r: Range): string {
  if (r.days === 1) return longDay(r.from)
  const [y1, m1, d1] = parts(r.from)
  const [y2, m2, d2] = parts(r.to)
  if (isWholeMonth(r)) return `${MONTHS[m1 - 1]} ${y1}`
  if (y1 !== y2) return `${d1} ${MONTHS[m1 - 1]} ${y1} – ${d2} ${MONTHS[m2 - 1]} ${y2}`
  if (m1 !== m2) return `${d1} ${MONTHS[m1 - 1]} – ${d2} ${MONTHS[m2 - 1]} ${y2}`
  return `${d1} – ${d2} ${MONTHS[m2 - 1]} ${y2}`
}
