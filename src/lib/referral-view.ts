// What a referral screen shows for one customer — shared by the customer's own page and their agent's screen.
import type { PrismaClient } from '@prisma/client'
import { bankByCode } from '@/lib/banks'
import { money } from '@/lib/money'
import { ensureReferralCode } from '@/lib/referral-code'
import { getReferralSettings } from '@/lib/referral-settings'
import { shortName } from '@/lib/referral'
import { movablePlanWhere } from '@/lib/bonus-wallet'

export async function referralView(client: PrismaClient, customerId: string) {
  const c = await client.customer.findUnique({
    where: { id: customerId },
    select: { id: true, type: true, walletBalance: true, referralDropped: true, referrer: { select: { firstName: true, lastName: true } } },
  })
  if (!c) return null
  const now = new Date()
  const [settings, code, earned, referredCount, entries, waiting, plans, lastW] = await Promise.all([
    getReferralSettings(client),
    ensureReferralCode(client, c.id),
    client.referralBonus.aggregate({ where: { referrerId: c.id }, _sum: { amount: true }, _count: true }),
    client.customer.count({ where: { referredBy: c.id } }),
    client.customerWalletEntry.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'desc' }, take: 30, select: { ref: true, type: true, amount: true, createdAt: true } }),
    client.bonusWithdrawal.findMany({ where: { customerId: c.id, status: 'Pending' }, orderBy: { requestedAt: 'desc' }, select: { ref: true, amount: true, requestedAt: true, bankName: true, accountNumber: true } }),
    client.savingsPlan.findMany({ where: movablePlanWhere(c.id, now), orderBy: { startDate: 'desc' }, select: { id: true, goal: true } }),
    client.bonusWithdrawal.findFirst({ where: { customerId: c.id }, orderBy: { requestedAt: 'desc' }, select: { bankCode: true, accountNumber: true, accountName: true } }),
  ])
  const bank = lastW ? bankByCode(lastW.bankCode) : null
  return {
    on: settings.on,
    amount: c.type === 'online' ? settings.onlineAmount : settings.cashAmount,
    type: c.type === 'online' ? 'online' as const : 'cash' as const,
    code,
    balance: money(c.walletBalance),
    earned: money(earned._sum.amount ?? 0),
    earnedCount: earned._count,
    referredCount,
    referredBy: c.referrer ? shortName(c.referrer) : null,
    /** Staff only (agent and office): why a code given at sign-up wasn't counted. The customer's own route leaves it out. */
    referralDropped: c.referralDropped,
    entries,
    waiting: waiting.map(w => ({ ref: w.ref, amount: w.amount, requestedAt: w.requestedAt, bank: `${w.bankName} ****${w.accountNumber.slice(-4)}` })),
    plans,
    lastBank: lastW && bank ? { bankCode: bank.code, bankName: bank.name, accountNumber: lastW.accountNumber, accountName: lastW.accountName } : null,
  }
}
