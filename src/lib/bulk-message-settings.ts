// Bulk SMS/email settings, kept in PlatformSetting 'bulkMessages' (docs/superpowers/specs/2026-12-07-bulk-messages-design.md).
// smsPricePerPage: what KudiSMS charges per SMS page, kept up to date by the super admin; the app can't learn it.
// emailDailyLimit: the mail host's daily sending limit; a bigger email send gets a warning, not a block.
import type { PrismaClient } from '@prisma/client'
import { logAudit } from '@/lib/audit'

export const BULK_SETTINGS_KEY = 'bulkMessages'
export type BulkSettings = { smsPricePerPage: number; emailDailyLimit: number }
export const BULK_DEFAULTS: BulkSettings = { smsPricePerPage: 0, emailDailyLimit: 300 }

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export function parseBulkSettings(body: unknown): { ok: true; value: BulkSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const price = num(b.smsPricePerPage)
  if (price === null || price < 0 || price > 100) return { ok: false, error: 'Enter an SMS price from ₦0 to ₦100 per page.' }
  const limit = num(b.emailDailyLimit)
  if (limit === null || !Number.isInteger(limit) || limit < 1 || limit > 100_000) return { ok: false, error: 'Enter an email daily limit from 1 to 100,000.' }
  return { ok: true, value: { smsPricePerPage: Math.round(price * 100) / 100, emailDailyLimit: limit } }
}

export async function getBulkSettings(client: Pick<PrismaClient, 'platformSetting'>): Promise<BulkSettings> {
  const row = await client.platformSetting.findUnique({ where: { key: BULK_SETTINGS_KEY } })
  if (!row) return { ...BULK_DEFAULTS }
  try {
    const r = parseBulkSettings(JSON.parse(row.value))
    return r.ok ? r.value : { ...BULK_DEFAULTS }
  } catch {
    return { ...BULK_DEFAULTS }
  }
}

export async function saveBulkSettings(client: Pick<PrismaClient, 'platformSetting'>, next: BulkSettings, before: BulkSettings, actor: { actorId?: string; actorName: string }): Promise<BulkSettings> {
  const value = JSON.stringify(next)
  await client.platformSetting.upsert({ where: { key: BULK_SETTINGS_KEY }, create: { key: BULK_SETTINGS_KEY, value }, update: { value } })
  await logAudit({
    action: 'bulk_settings_changed', entity: 'PlatformSetting', entityId: BULK_SETTINGS_KEY, actorType: 'admin', ...actor,
    details: `SMS price per page ₦${before.smsPricePerPage} → ₦${next.smsPricePerPage}; email daily limit ${before.emailDailyLimit} → ${next.emailDailyLimit}`,
  })
  return next
}
