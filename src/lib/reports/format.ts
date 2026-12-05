// Text for report figures. Shared by the builders, the PDF and the Excel summary so they never disagree.
import { money } from '@/lib/money'
import type { Cell } from './model'

const MINUS = '−'
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WAT_MS = 3_600_000

function grouped(n: number, decimals: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** ₦1,240,500 · ₦1,240,500.50 · −₦9,120,500. `signed` shows a positive amount as an outflow. */
export function naira(v: number, signed?: boolean): string {
  const r = money(v)
  const neg = (signed && r !== 0) || r < 0
  const abs = Math.abs(r)
  const body = grouped(abs, Number.isInteger(abs) ? 0 : 2)
  return `${neg ? MINUS : ''}₦${body}`
}

/** For sentences: ₦23.2m, ₦1.49m, ₦910k, ₦950. */
export function short(v: number): string {
  const a = Math.abs(v)
  const sign = v < 0 ? MINUS : ''
  if (a >= 1_000_000) {
    const m = a / 1_000_000
    return `${sign}₦${m >= 10 ? m.toFixed(1) : m.toFixed(2)}m`
  }
  if (a >= 1_000) return `${sign}₦${Math.round(a / 1000)}k`
  return `${sign}₦${Math.round(a)}`
}

/** Fraction change, or null when there is nothing to compare with. */
export function change(now: number, prev: number): number | null {
  return prev === 0 ? null : (now - prev) / prev
}

export function changeFrac(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—'
  const p = Math.abs(v * 100).toFixed(1)
  if (p === '0.0') return '0.0%'
  return `${v > 0 ? '▲' : '▼'} ${p}%`
}

export function changeText(now: number, prev: number): string {
  return changeFrac(change(now, prev))
}

export function pctText(v: number): string {
  return `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`
}

function wat(d: Date): Date {
  return new Date(d.getTime() + WAT_MS)
}

export function watTime(d: Date): string {
  return wat(d).toISOString().slice(11, 16)
}

export function watDate(d: Date): string {
  const w = wat(d)
  return `${w.getUTCDate()} ${MON[w.getUTCMonth()]}`
}

export function watDateTime(d: Date): string {
  const w = wat(d)
  return `${w.getUTCDate()} ${MON[w.getUTCMonth()]} ${w.getUTCFullYear()}, ${watTime(d)} WAT`
}

export function cellText(c: Cell): string {
  switch (c.t) {
    case 'text': return c.sub ? `${c.v} ${c.sub}` : c.v
    case 'money': return naira(c.v, c.signed)
    case 'int': return grouped(c.v, 0)
    case 'pct': return pctText(c.v)
    case 'change': return changeFrac(c.v)
    case 'bar': return ''
  }
}
