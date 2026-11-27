// Early redemption fee for cash (agent-registered) daily, weekly and monthly plans (owner's rule, Nov 2026): when a cash
// customer redeems before the plan's end, a percentage of the amount saved is taken on top of the usual commission fee,
// and the agent gets the share super admin sets. Online plans have their own early Platform Fee (online-redeem-fee.ts),
// flexible cash plans their own early penalty (flexible-savings.ts), and Ajo pots their own fee; none of those pay this.
import type { PrismaClient } from '@prisma/client'
import { isFlexible } from '@/lib/flexible-savings'

export const CASH_EARLY_FEE_KEY = 'cashEarlyFee'
export const CASH_EARLY_FEE_MAX_PCT = 25
export type CashEarlyFee = { pct: number; agentSharePct: number }
export const CASH_EARLY_FEE_DEFAULT: CashEarlyFee = { pct: 0, agentSharePct: 0 }

const cents = (n: number) => Math.round(n * 100) / 100

/** Narrow an untrusted setting; errors are per field. */
export function parseCashEarlyFee(raw: unknown): { ok: true; value: CashEarlyFee } | { ok: false; errors: Record<string, string> } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const num = (v: unknown) => (v === '' || v === null || v === undefined ? NaN : Number(v))
  const pct = num(b.pct), agentSharePct = num(b.agentSharePct)
  const errors: Record<string, string> = {}
  if (!Number.isFinite(pct) || pct < 0 || pct > CASH_EARLY_FEE_MAX_PCT) errors.pct = `Enter a percentage from 0 to ${CASH_EARLY_FEE_MAX_PCT}.`
  if (!Number.isFinite(agentSharePct) || agentSharePct < 0 || agentSharePct > 100) errors.agentSharePct = 'Enter a percentage from 0 to 100.'
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, value: { pct: cents(pct), agentSharePct: cents(agentSharePct) } }
}

/** The current setting. A corrupt row means no fee, so it can never overcharge anyone. */
export async function getCashEarlyFee(client: Pick<PrismaClient, 'platformSetting'>): Promise<CashEarlyFee> {
  // A database error is not "no fee": it stops here, rather than letting a redemption through uncharged.
  const s = await client.platformSetting.findUnique({ where: { key: CASH_EARLY_FEE_KEY } })
  if (!s) return { ...CASH_EARLY_FEE_DEFAULT }
  try {
    const parsed = parseCashEarlyFee(JSON.parse(s.value))
    return parsed.ok ? parsed.value : { ...CASH_EARLY_FEE_DEFAULT }
  } catch {
    return { ...CASH_EARLY_FEE_DEFAULT }
  }
}

/** Whether this plan can pay the fee at all: a cash daily, weekly or monthly plan. */
export function paysCashEarlyFee(plan: { cadence: string | null; source: string | null }): boolean {
  return plan.source !== 'self' && plan.cadence !== 'ajo' && !isFlexible(plan.cadence)
}

/** The fee on the amount saved and the agent's part; nothing unless the plan pays it and is redeemed before its end. */
export function cashEarlyFeeOn(
  plan: { cadence: string | null; source: string | null; maturityDate: Date },
  saved: number,
  rate: CashEarlyFee,
  at: Date,
): { fee: number; agent: number } {
  if (!paysCashEarlyFee(plan) || at >= plan.maturityDate || !(rate.pct > 0)) return { fee: 0, agent: 0 }
  const fee = cents(Math.max(0, saved) * rate.pct / 100)
  return { fee, agent: cents(fee * rate.agentSharePct / 100) }
}
