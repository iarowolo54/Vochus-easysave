// The super admin's referral bonus settings, kept in PlatformSetting 'referralBonus'. Ships off.
// onSince is when it was last turned on: only first savings from then on earn a bonus, so switching it on never
// pays out for old referrals in one go.
import type { PrismaClient } from '@prisma/client'
import { logAudit } from '@/lib/audit'

export const REFERRAL_SETTINGS_KEY = 'referralBonus'
export const MAX_BONUS = 100_000

// minSaving: the friend's savings must add up to at least this before the bonus is paid (owner, 2026-12-07), so a
// made-up account with one tiny saving earns nothing. 0 = any saving.
export type ReferralSettings = { on: boolean; onlineAmount: number; cashAmount: number; minSaving: number; onSince: string | null }
export const REFERRAL_DEFAULTS: ReferralSettings = { on: false, onlineAmount: 0, cashAmount: 0, minSaving: 0, onSince: null }

const AMOUNT_ERROR = 'Enter an amount from ₦0 to ₦100,000.'
const wholeNaira = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_BONUS ? v : null

export function parseReferralSettings(body: unknown, prev: ReferralSettings, now: Date): { ok: true; value: ReferralSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const onlineAmount = wholeNaira(b.onlineAmount)
  const cashAmount = wholeNaira(b.cashAmount)
  if (onlineAmount === null || cashAmount === null) return { ok: false, error: AMOUNT_ERROR }
  const minSaving = b.minSaving === undefined ? prev.minSaving : wholeNaira(b.minSaving)
  if (minSaving === null) return { ok: false, error: 'Enter a smallest saving from ₦0 to ₦100,000.' }
  const on = b.on === true
  if (on && onlineAmount === 0 && cashAmount === 0) return { ok: false, error: 'Set at least one bonus amount before turning it on.' }
  const onSince = !on ? null : prev.on && prev.onSince ? prev.onSince : now.toISOString()
  return { ok: true, value: { on, onlineAmount, cashAmount, minSaving, onSince } }
}

/** The bonus for a referrer of this Customer.type: online → the online amount, otherwise the cash amount. */
export function amountFor(s: ReferralSettings, referrerType: string): number {
  return referrerType === 'online' ? s.onlineAmount : s.cashAmount
}

function fromStored(raw: string | null): ReferralSettings {
  if (!raw) return { ...REFERRAL_DEFAULTS }
  try {
    const v = JSON.parse(raw) as Partial<ReferralSettings>
    return {
      on: v.on === true,
      onlineAmount: wholeNaira(v.onlineAmount) ?? 0,
      cashAmount: wholeNaira(v.cashAmount) ?? 0,
      minSaving: wholeNaira(v.minSaving) ?? 0,
      onSince: typeof v.onSince === 'string' ? v.onSince : null,
    }
  } catch {
    return { ...REFERRAL_DEFAULTS }
  }
}

export async function getReferralSettings(client: Pick<PrismaClient, 'platformSetting'>): Promise<ReferralSettings> {
  const row = await client.platformSetting.findUnique({ where: { key: REFERRAL_SETTINGS_KEY } })
  return fromStored(row?.value ?? null)
}

export async function saveReferralSettings(client: PrismaClient, next: ReferralSettings, before: ReferralSettings, actor: { id?: string; name: string }): Promise<ReferralSettings> {
  const value = JSON.stringify(next)
  await client.platformSetting.upsert({ where: { key: REFERRAL_SETTINGS_KEY }, create: { key: REFERRAL_SETTINGS_KEY, value }, update: { value } })
  logAudit({
    action: 'referral_settings_changed', entity: 'PlatformSetting', entityId: REFERRAL_SETTINGS_KEY, actorType: 'admin', actorId: actor.id, actorName: actor.name,
    details: `Referral bonus ${before.on ? 'on' : 'off'} → ${next.on ? 'on' : 'off'}; online ₦${before.onlineAmount.toLocaleString()} → ₦${next.onlineAmount.toLocaleString()}; cash ₦${before.cashAmount.toLocaleString()} → ₦${next.cashAmount.toLocaleString()}; smallest saving ₦${before.minSaving.toLocaleString()} → ₦${next.minSaving.toLocaleString()}`,
  })
  return next
}
