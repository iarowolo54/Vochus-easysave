// Pure rules for the agent monthly award and Agent of the Month (docs/superpowers/specs/2026-11-18-agent-monthly-award-design.md).
// No database here: src/lib/agent-award.ts does the reads and writes.
import { money } from './money'

export const AWARD_SETTINGS_KEY = 'agentAward'

/** One bonus level: reach `customers` new savers in a month and the month's bonus comes to `amount` in total. */
export type AwardTier = { customers: number; amount: number }
export const MAX_TIERS = 10

export type AwardSettings = {
  /** Lowest level first; both customers and amount rise level by level. */
  tiers: AwardTier[]
  enabled: boolean
  winnerMin: number
  /** The Lagos month the award was first turned on. No bonus or winner for any month before it. */
  enabledFrom: string | null
  signatoryName: string
  /** data:image/png|jpeg;base64,… — null uses the built-in signature. */
  signatureImage: string | null
  contactEmail: string
  contactPhone: string
}

export const AWARD_DEFAULTS: AwardSettings = {
  tiers: [{ customers: 20, amount: 10000 }],
  enabled: false,
  winnerMin: 1,
  enabledFrom: null,
  signatoryName: 'Vochus Management',
  signatureImage: null,
  contactEmail: 'info@vochuseasysave.com',
  contactPhone: '+234 803 394 8570',
}

// Lagos is UTC+1 all year (no daylight saving).
const LAGOS_MS = 3_600_000
const pad = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM' of this instant in Lagos. */
export function periodOf(d: Date): string {
  const l = new Date(d.getTime() + LAGOS_MS)
  return `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}`
}

/** [start, end) instants of a Lagos month. */
export function periodRange(p: string): { start: Date; end: Date } {
  const [y, m] = p.split('-').map(Number)
  return { start: new Date(Date.UTC(y, m - 1, 1) - LAGOS_MS), end: new Date(Date.UTC(y, m, 1) - LAGOS_MS) }
}

export function previousPeriod(p: string): string {
  const [y, m] = p.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`
}

/** "October 2026". */
export function monthLabel(p: string): string {
  const [y, m] = p.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Stored JSON → settings. Bad or missing values fall back to the defaults. */
export function parseAwardSettings(raw: string | null): AwardSettings {
  if (!raw) return { ...AWARD_DEFAULTS }
  let o: unknown
  try { o = JSON.parse(raw) } catch { return { ...AWARD_DEFAULTS } }
  if (!o || typeof o !== 'object') return { ...AWARD_DEFAULTS }
  const r = o as Record<string, unknown>
  const num = (k: keyof AwardSettings) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? (r[k] as number) : (AWARD_DEFAULTS[k] as number))
  const str = (k: keyof AwardSettings) => (typeof r[k] === 'string' ? (r[k] as string) : (AWARD_DEFAULTS[k] as string))
  // Settings saved before levels existed hold one target and one amount: they become a single level.
  const tiers = Array.isArray(r.tiers) && r.tiers.length && checkTiers(r.tiers) === null
    ? (r.tiers as AwardTier[]).map(t => ({ customers: t.customers, amount: t.amount }))
    : typeof r.requiredCustomers === 'number' && typeof r.rewardAmount === 'number' && checkTiers([{ customers: r.requiredCustomers, amount: r.rewardAmount }]) === null
      ? [{ customers: r.requiredCustomers, amount: r.rewardAmount }]
      : AWARD_DEFAULTS.tiers.map(t => ({ ...t }))
  return {
    tiers,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : AWARD_DEFAULTS.enabled,
    winnerMin: num('winnerMin'),
    enabledFrom: typeof r.enabledFrom === 'string' && /^\d{4}-\d{2}$/.test(r.enabledFrom) ? r.enabledFrom : null,
    signatoryName: str('signatoryName'),
    signatureImage: typeof r.signatureImage === 'string' ? r.signatureImage : null,
    contactEmail: str('contactEmail'),
    contactPhone: str('contactPhone'),
  }
}

/** Why a list of levels can't be saved, or null when it's fine. */
export function checkTiers(raw: unknown): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return 'Add at least one bonus level.'
  if (raw.length > MAX_TIERS) return `At most ${MAX_TIERS} bonus levels.`
  let prev: AwardTier | null = null
  for (const [i, t] of raw.entries()) {
    const n = i + 1
    if (!t || typeof t !== 'object') return `Level ${n} is incomplete.`
    const { customers, amount } = t as Record<string, unknown>
    if (typeof customers !== 'number' || !Number.isInteger(customers) || customers < 1 || customers > 1000) return `Level ${n}: new savers must be a whole number from 1 to 1,000.`
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return `Level ${n}: the bonus must be more than ₦0 and at most ₦1,000,000.`
    if (prev && customers <= prev.customers) return `Level ${n} must need more new savers than level ${n - 1}.`
    if (prev && amount <= prev.amount) return `Level ${n} must pay more than level ${n - 1}.`
    prev = { customers, amount }
  }
  return null
}

/** Levels reached with this many new savers: 0 means none yet. */
export function tiersReached(tiers: AwardTier[], counted: number): number {
  return tiers.filter(t => counted >= t.customers).length
}

/** What reaching level `tier` (1 = lowest) adds: its bonus less the level below's, so the month totals the top level's bonus. */
export function tierTopUp(tiers: AwardTier[], tier: number): number {
  const here = tiers[tier - 1]?.amount ?? 0
  const below = tier > 1 ? tiers[tier - 2]?.amount ?? 0 : 0
  return money(Math.max(0, here - below))
}

/** The next level still to reach, or null at the top. */
export function nextTier(tiers: AwardTier[], counted: number): AwardTier | null {
  return tiers.find(t => counted < t.customers) ?? null
}

const SIGNATURE_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/
const MAX_SIGNATURE_CHARS = 400_000 // ≈ 300 KB of image

export type EditableAwardSettings = Omit<AwardSettings, 'enabledFrom'>

/** Checks a super admin's settings form. */
export function validateAwardSettings(body: unknown): { ok: true; value: EditableAwardSettings } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Send the award settings.' }
  const b = body as Record<string, unknown>
  const int = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
  const tierError = checkTiers(b.tiers)
  if (tierError) return { ok: false, error: tierError }
  if (!int(b.winnerMin, 1, 1000)) return { ok: false, error: 'Agent of the Month minimum must be a whole number from 1 to 1,000.' }
  if (typeof b.enabled !== 'boolean') return { ok: false, error: 'Say whether the award is on or off.' }
  const text = (v: unknown, label: string, required: boolean): string | { error: string } => {
    const s = typeof v === 'string' ? v.trim() : ''
    if (required && !s) return { error: `${label} is needed.` }
    if (s.length > 100) return { error: `${label} is too long.` }
    return s
  }
  const signatoryName = text(b.signatoryName, 'Signatory', true)
  const contactEmail = text(b.contactEmail, 'Contact email', false)
  const contactPhone = text(b.contactPhone, 'Contact phone', false)
  for (const v of [signatoryName, contactEmail, contactPhone]) if (typeof v !== 'string') return { ok: false, error: v.error }
  let signatureImage: string | null = null
  if (b.signatureImage !== null && b.signatureImage !== undefined) {
    if (typeof b.signatureImage !== 'string' || !SIGNATURE_RE.test(b.signatureImage)) return { ok: false, error: 'The signature must be a PNG or JPG picture.' }
    if (b.signatureImage.length > MAX_SIGNATURE_CHARS) return { ok: false, error: 'The signature picture is too big (300 KB at most).' }
    signatureImage = b.signatureImage
  }
  return {
    ok: true,
    value: {
      tiers: (b.tiers as AwardTier[]).map(t => ({ customers: t.customers, amount: money(t.amount) })),
      enabled: b.enabled,
      winnerMin: b.winnerMin as number,
      signatoryName: signatoryName as string,
      signatureImage,
      contactEmail: contactEmail as string,
      contactPhone: contactPhone as string,
    },
  }
}

export type AwardDecision = 'pay' | 'below' | 'disabled' | 'before-go-live' | 'agent-inactive'

export function awardDecision(f: { settings: AwardSettings; period: string; counted: number; agentStatus: string }): AwardDecision {
  const s = f.settings
  if (!s.enabled) return 'disabled'
  if (!s.enabledFrom || f.period < s.enabledFrom) return 'before-go-live'
  if (tiersReached(s.tiers, f.counted) === 0) return 'below'
  if (f.agentStatus !== 'Active') return 'agent-inactive'
  return 'pay'
}

/** Most first savers in the month wins; a tie goes to whoever reached that count first. */
export function pickWinner(rows: { agentId: string; firstSavedAt: Date[] }[], winnerMin: number): { agentId: string; count: number } | null {
  let best: { agentId: string; count: number; reachedAt: number } | null = null
  for (const r of rows) {
    const count = r.firstSavedAt.length
    if (count < winnerMin || count === 0) continue
    const reachedAt = Math.max(...r.firstSavedAt.map(d => d.getTime()))
    if (!best || count > best.count || (count === best.count && reachedAt < best.reachedAt)) best = { agentId: r.agentId, count, reachedAt }
  }
  return best && { agentId: best.agentId, count: best.count }
}

/** Months the nightly re-check looks at: last month (a bonus missed on its last evening) and this month. */
export function reconcilePeriods(now: Date): string[] {
  const current = periodOf(now)
  return [previousPeriod(current), current]
}
