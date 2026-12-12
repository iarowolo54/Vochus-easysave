// Spin & Win: the rules with no database in them. A public wheel for people new to Vochus; a win is held out of the
// prize pool and paid into the bonus balance when the winner signs up. Design: docs/superpowers/specs/2026-12-12-spin-and-win-design.md
// Decisions taken while building: docs/superpowers/specs/2026-12-12-spin-and-win-decisions.md

export type SpinKind = 'prize' | 'none' | 'again'
export type Slice = { id: string; label: string; kind: SpinKind; amount: number; chance: number; color: string }
export type SliceInput = Omit<Slice, 'id'>
export type SpinSettings = { enabled: boolean; houseAgentCode: string; holdHours: number }

export const SPIN_SETTINGS_KEY = 'spinAndWin'
export const SPIN_DEFAULTS: SpinSettings = { enabled: false, houseAgentCode: 'AGT-00005', holdHours: 48 }
export const SPIN_POOL = 'spin_pool'
export const SPIN_COOKIE = 'spin_token'
export const MAX_PRIZE = 100_000
export const MAX_CHANCE = 1000
export const MAX_HOLD_HOURS = 168
export const MIN_SLICES = 2
export const MAX_SLICES = 12
export const MAX_LABEL = 18
/** Spins one play may take in all: the first plus "try again" re-spins. On the last one "try again" can't come up. */
export const MAX_SPINS = 3

const KINDS: readonly SpinKind[] = ['prize', 'none', 'again']
const isKind = (v: unknown): v is SpinKind => typeof v === 'string' && (KINDS as readonly string[]).includes(v)

export function parseWheel(body: unknown): { ok: true; slices: SliceInput[] } | { ok: false; error: string } {
  const list = Array.isArray(body) ? body : (body && typeof body === 'object' ? (body as { slices?: unknown }).slices : null)
  if (!Array.isArray(list)) return { ok: false, error: 'Send the wheel’s slices.' }
  if (list.length < MIN_SLICES || list.length > MAX_SLICES) return { ok: false, error: `The wheel needs ${MIN_SLICES} to ${MAX_SLICES} slices.` }
  const slices: SliceInput[] = []
  for (let i = 0; i < list.length; i++) {
    const n = i + 1
    const s = (list[i] && typeof list[i] === 'object' ? list[i] : {}) as Record<string, unknown>
    const label = typeof s.label === 'string' ? s.label.trim() : ''
    if (!label) return { ok: false, error: `Slice ${n}: enter the text shown on the wheel.` }
    if (label.length > MAX_LABEL) return { ok: false, error: `Slice ${n}: keep the text to ${MAX_LABEL} characters.` }
    if (!isKind(s.kind)) return { ok: false, error: `Slice ${n}: choose prize, no prize or try again.` }
    const amount = s.kind === 'prize' ? s.amount : 0
    if (s.kind === 'prize' && !(typeof amount === 'number' && Number.isInteger(amount) && amount >= 1 && amount <= MAX_PRIZE)) {
      return { ok: false, error: `Slice ${n}: enter a prize from ₦1 to ₦100,000.` }
    }
    const chance = s.chance
    if (!(typeof chance === 'number' && Number.isInteger(chance) && chance >= 0 && chance <= MAX_CHANCE)) {
      return { ok: false, error: `Slice ${n}: enter a chance from 0 to ${MAX_CHANCE}.` }
    }
    const color = typeof s.color === 'string' ? s.color.trim().toLowerCase() : ''
    if (!/^#[0-9a-f]{6}$/.test(color)) return { ok: false, error: `Slice ${n}: choose a colour.` }
    slices.push({ label, kind: s.kind, amount: amount as number, chance, color })
  }
  if (slices.every(s => s.chance === 0)) return { ok: false, error: 'At least one slice needs a chance above 0.' }
  if (!slices.some(s => s.kind === 'prize')) return { ok: false, error: 'Add at least one prize slice.' }
  if (!slices.some(s => s.kind === 'prize' && s.chance > 0)) return { ok: false, error: 'At least one prize needs a chance above 0.' }
  return { ok: true, slices }
}

export function parseSpinSettings(body: unknown): { ok: true; value: SpinSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const code = typeof b.houseAgentCode === 'string' ? b.houseAgentCode.trim().toUpperCase() : ''
  if (!/^AGT-\d{5}$/.test(code)) return { ok: false, error: 'Enter the agent ID, like AGT-00005.' }
  const holdHours = b.holdHours
  if (!(typeof holdHours === 'number' && Number.isInteger(holdHours) && holdHours >= 1 && holdHours <= MAX_HOLD_HOURS)) {
    return { ok: false, error: `Enter a time to claim from 1 to ${MAX_HOLD_HOURS} hours.` }
  }
  return { ok: true, value: { enabled: b.enabled === true, houseAgentCode: code, holdHours } }
}

/** Slices that can come up now: a chance above 0, a prize the free pool can cover, and "try again" only if spins are left. */
export function eligibleSlices(slices: Slice[], poolFree: number, spinsUsed = 0): Slice[] {
  return slices.filter(s => s.chance > 0
    && (s.kind !== 'prize' || s.amount <= poolFree)
    && (s.kind !== 'again' || spinsUsed + 1 < MAX_SPINS))
}

/** Open when switched on and at least one prize the pool can cover can come up. */
export function isOpen(settings: Pick<SpinSettings, 'enabled'>, slices: Slice[], poolFree: number): boolean {
  return settings.enabled && eligibleSlices(slices, poolFree).some(s => s.kind === 'prize')
}

/** Weighted pick; rand in [0, 1). null when no prize could come up (the game is closed). */
export function pickSlice(slices: Slice[], poolFree: number, rand: number, spinsUsed = 0): Slice | null {
  const live = eligibleSlices(slices, poolFree, spinsUsed)
  if (!live.some(s => s.kind === 'prize')) return null
  const total = live.reduce((t, s) => t + s.chance, 0)
  let at = Math.min(Math.max(rand, 0), 0.999999999) * total
  for (const s of live) {
    if (at < s.chance) return s
    at -= s.chance
  }
  return live[live.length - 1]
}

/** Each slice's odds in % over every slice with a chance (what the admin sees). */
export function chancePercents(slices: Pick<Slice, 'chance'>[]): number[] {
  const total = slices.reduce((t, s) => t + (s.chance > 0 ? s.chance : 0), 0)
  return slices.map(s => (total > 0 && s.chance > 0 ? Math.round((s.chance / total) * 1000) / 10 : 0))
}

/** Expected prize paid per spin in naira, if every win were claimed (helps the admin size the pool). */
export function expectedPrizePerSpin(slices: Pick<Slice, 'kind' | 'amount' | 'chance'>[]): number {
  const total = slices.reduce((t, s) => t + (s.chance > 0 ? s.chance : 0), 0)
  if (total === 0) return 0
  return Math.round(slices.reduce((t, s) => t + (s.kind === 'prize' && s.chance > 0 ? s.amount * s.chance : 0), 0) / total)
}

export type HoldDecision = 'ok' | 'not_won' | 'already_held' | 'pool_empty'
export function holdDecision(play: { status: string; amount: number } | null, poolFree: number): HoldDecision {
  if (!play) return 'not_won'
  if (play.status === 'Held' || play.status === 'Claimed') return 'already_held'
  if (play.status !== 'Won') return 'not_won'
  return play.amount <= poolFree ? 'ok' : 'pool_empty'
}

/** Can this sign-up claim the play's prize? Emails are compared normalised. */
export type SpinEnrolRule = 'ok' | 'expired' | 'mismatch' | 'missing'
export function spinEnrolRules(
  play: { status: string; email: string | null; heldUntil: Date | null } | null, email: string, now: Date,
): SpinEnrolRule {
  if (!play || (play.status !== 'Held' && play.status !== 'Expired')) return 'missing'
  if (!play.email || play.email !== email.trim().toLowerCase()) return 'mismatch'
  if (play.status === 'Expired' || !play.heldUntil || play.heldUntil <= now) return 'expired'
  return 'ok'
}

/** The wheel the client sent in their demo, with sensible chances: mostly small prizes, rarely the top one. */
export const STARTER_WHEEL: SliceInput[] = [
  { label: '₦2,000', kind: 'prize', amount: 2000, chance: 30, color: '#e94b59' },
  { label: '₦5,000', kind: 'prize', amount: 5000, chance: 12, color: '#f7bd45' },
  { label: '₦10,000', kind: 'prize', amount: 10000, chance: 4, color: '#208b62' },
  { label: 'No prize', kind: 'none', amount: 0, chance: 25, color: '#34435e' },
  { label: 'Better luck', kind: 'none', amount: 0, chance: 15, color: '#8c70c8' },
  { label: '₦20,000', kind: 'prize', amount: 20000, chance: 1, color: '#2876c7' },
  { label: 'Try again', kind: 'again', amount: 0, chance: 13, color: '#f07835' },
]

/** Why a device was stopped from Spin & Win, in the words staff see. */
export type SpinBlockReason = 'repeat_device' | 'email_tries' | 'bank_shared'
export const SPIN_BLOCK_REASON: Record<SpinBlockReason, string> = {
  repeat_device: 'Spun again after clearing the browser or in a private window',
  email_tries: 'Tried several emails that already have an account or a prize',
  bank_shared: 'Prize sent to a bank account another winner used',
}
