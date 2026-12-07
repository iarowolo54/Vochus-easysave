// Paying the referral bonus: once a referred customer has made their first saving, the customer who referred them
// gets the bonus in their referral bonus balance (Customer.walletBalance). Owner's rules, 2026-12-05.
// creditReferralBonus is safe to call any number of times — the unique ReferralBonus.referredId means it pays once —
// so it runs straight after every saving path, and the nightly cron catches anyone a failed call missed.
import { Prisma, type PrismaClient } from '@prisma/client'
import { genTxnRef } from '@/lib/ref'
import { money } from '@/lib/money'
import { formatNaira } from '@/lib/format'
import { notifications, notify } from '@/lib/notifications'
import { amountFor, getReferralSettings, type ReferralSettings } from '@/lib/referral-settings'

export type BonusFacts = {
  settings: ReferralSettings; referredBy: string | null; alreadyPaid: boolean; feeOwed: number; firstSavingAt: Date | null; savedTotal: number; referrerType: string
}
export type BonusDecision =
  | { pay: true; amount: number }
  | { pay: false; reason: 'off' | 'not_referred' | 'already_paid' | 'fee_owed' | 'no_saving' | 'before_on' | 'below_min' | 'zero_amount' }

export function bonusDecision(f: BonusFacts): BonusDecision {
  if (!f.settings.on) return { pay: false, reason: 'off' }
  if (!f.referredBy) return { pay: false, reason: 'not_referred' }
  if (f.alreadyPaid) return { pay: false, reason: 'already_paid' }
  if (f.feeOwed > 0) return { pay: false, reason: 'fee_owed' }
  if (!f.firstSavingAt) return { pay: false, reason: 'no_saving' }
  // Only first savings made while the bonus was on: turning it on never pays out for old referrals in one go.
  if (f.settings.onSince && f.firstSavingAt < new Date(f.settings.onSince)) return { pay: false, reason: 'before_on' }
  if (money(f.savedTotal) < f.settings.minSaving) return { pay: false, reason: 'below_min' }
  const amount = amountFor(f.settings, f.referrerType)
  return amount > 0 ? { pay: true, amount } : { pay: false, reason: 'zero_amount' }
}

export async function creditReferralBonus(client: PrismaClient, referredId: string): Promise<{ paid: boolean; reason?: string }> {
  const settings = await getReferralSettings(client)
  if (!settings.on) return { paid: false, reason: 'off' }
  const referred = await client.customer.findUnique({ where: { id: referredId }, select: { referredBy: true, registrationFeeOwed: true, firstName: true, lastName: true } })
  if (!referred?.referredBy) return { paid: false, reason: 'not_referred' }
  const [referrer, already, first, saved] = await Promise.all([
    client.customer.findUnique({ where: { id: referred.referredBy }, select: { id: true, type: true, status: true, firstName: true, lastName: true } }),
    client.referralBonus.findUnique({ where: { referredId }, select: { id: true } }),
    client.transaction.findFirst({ where: { customerId: referredId, type: 'saving', status: 'Done' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    client.transaction.aggregate({ where: { customerId: referredId, type: 'saving', status: 'Done' }, _sum: { amount: true } }),
  ])
  // A closed or suspended referrer isn't paid now; the nightly catch-up pays them if they're active again in time.
  if (!referrer || referrer.status !== 'Active') return { paid: false, reason: 'referrer_inactive' }
  const d = bonusDecision({
    settings, referredBy: referred.referredBy, alreadyPaid: !!already, feeOwed: referred.registrationFeeOwed, firstSavingAt: first?.createdAt ?? null, savedTotal: saved._sum.amount ?? 0, referrerType: referrer.type,
  })
  if (!d.pay) return { paid: false, reason: d.reason }

  try {
    await client.$transaction(async tx => {
      // notify: referralBonusEarned
      const bonus = await tx.referralBonus.create({ data: { referrerId: referrer.id, referredId, amount: d.amount, referrerType: referrer.type }, select: { id: true } })
      const after = await tx.customer.update({ where: { id: referrer.id }, data: { walletBalance: { increment: d.amount } }, select: { walletBalance: true } })
      const ref = genTxnRef('RB')
      await tx.customerWalletEntry.create({ data: { customerId: referrer.id, type: 'referral_bonus', amount: d.amount, balanceAfter: money(after.walletBalance), ref } })
      await tx.auditLog.create({
        data: {
          action: 'referral_bonus_paid', entity: 'ReferralBonus', entityId: bonus.id, actorType: 'system', actorName: 'System',
          details: `${formatNaira(d.amount, { minor: !Number.isInteger(d.amount) })} referral bonus (${ref}) to ${referrer.firstName} ${referrer.lastName} for ${referred.firstName} ${referred.lastName}’s first saving`,
        },
      })
      await notify(tx, notifications.referralBonusEarned({ bonusId: bonus.id, referrerId: referrer.id, referredFirstName: referred.firstName, amount: d.amount }))
    })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { paid: false, reason: 'already_paid' }
    throw e
  }
  return { paid: true }
}

const CATCH_UP_DAYS = 60
const CATCH_UP_MAX = 200

/**
 * Who the nightly catch-up should try: referred, unpaid, fee cleared, an active referrer of a type with a non-zero
 * amount, and a first saving made since the later of when the bonus was turned on and 60 days ago. Anyone who can
 * never be paid is left out, so they can't crowd out real misses night after night.
 */
export function catchUpWhere(settings: ReferralSettings, now: Date) {
  const windowStart = new Date(now.getTime() - CATCH_UP_DAYS * 86_400_000)
  const onSince = settings.onSince ? new Date(settings.onSince) : windowStart
  const from = onSince > windowStart ? onSince : windowStart
  const referrerType = settings.cashAmount <= 0 ? { type: 'online' } : settings.onlineAmount <= 0 ? { type: { not: 'online' } } : {}
  return {
    referredBy: { not: null },
    bonusFor: null,
    registrationFeeOwed: { lte: 0 },
    referrer: { status: 'Active', ...referrerType },
    transactions: { some: { type: 'saving', status: 'Done' } },
    NOT: { transactions: { some: { type: 'saving', status: 'Done', createdAt: { lt: from } } } },
  }
}

/** Nightly: referred customers who have saved but whose referrer wasn't paid (a call that failed). Returns how many were paid. */
export async function payMissedReferralBonuses(client: PrismaClient, now: Date = new Date()): Promise<number> {
  const settings = await getReferralSettings(client)
  if (!settings.on) return 0
  const due = await client.customer.findMany({ where: catchUpWhere(settings, now), orderBy: { createdAt: 'asc' }, select: { id: true }, take: CATCH_UP_MAX })
  let paid = 0
  for (const c of due) {
    const r = await creditReferralBonus(client, c.id).catch(() => ({ paid: false }))
    if (r.paid) paid++
  }
  return paid
}
