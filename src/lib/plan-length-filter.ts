/**
 * The agent Customers "plan length" filter. Plans are made as 31/62/93/186/365 days (daily),
 * 28/56/84/168/364 (weekly), 30/60/90/180/365 (monthly), or any length from a custom or flexible
 * end date, so the filter matches a range of days, not one exact number.
 */
export const PLAN_LENGTHS = [
  { value: '1m', label: '1 month', min: 1, max: 45 },
  { value: '2m', label: '2 months', min: 46, max: 75 },
  { value: '3m', label: '3 months', min: 76, max: 135 },
  { value: '6m', label: '6 months', min: 136, max: 270 },
  { value: '12m', label: '12 months or more', min: 271, max: null },
] as const

/** The day range for a filter value, or null when the value is empty or unknown. */
export function planLengthRange(value: string): { gte: number; lte?: number } | null {
  const b = PLAN_LENGTHS.find(l => l.value === value)
  if (!b) return null
  return b.max === null ? { gte: b.min } : { gte: b.min, lte: b.max }
}
