// The registration fee for a cash saver can be paid two ways, chosen by the agent at enrolment:
//   'wallet'  – the customer paid the agent cash; the agent's wallet pays at approval (customer-request.ts).
//   'savings' – nothing is taken at approval; the customer owes the fee, and it comes out of their first savings
//               (any plan) until it is paid. Each part is a 'registration_savings' transaction.
// Both ways split the fee the same: the card cost first, then revenue.
import { notifications, notify } from '@/lib/notifications'
import type { Prisma } from '@prisma/client'
import { formatNaira } from '@/lib/format'
import { money } from '@/lib/wallet-guard'
import { REGISTRATION_CARD_COST, REGISTRATION_FEE } from '@/lib/wallet-rates'

export type FeeFrom = 'wallet' | 'savings'

/** The ref of the fee part taken from a saving (or a Bulk Savings batch): the saving's own ref plus '-REG'. */
export const registrationRefOf = (savingRef: string) => `${savingRef}-REG`

/** Anything but exactly 'savings' is the wallet, today's rule. */
export function parseFeeFrom(v: unknown): FeeFrom {
  return v === 'savings' ? 'savings' : 'wallet'
}

/** How much of one saving goes to the fee: all of what is owed, or all of the saving if that is less. */
export function registrationTake(owed: number, available: number): number {
  return money(Math.max(0, Math.min(owed, available)))
}

/** Where one part of the fee goes: the card cost until it is covered, then revenue. */
export function registrationSplit(fee: number, owedBefore: number, take: number): { card: number; revenue: number } {
  const paidBefore = money(fee - owedBefore)
  const cardLeft = Math.max(0, money(Math.min(REGISTRATION_CARD_COST, fee) - paidBefore))
  const card = money(Math.min(take, cardLeft))
  return { card, revenue: money(take - card) }
}

/** Credits the platform's card-cost and revenue wallets with one payment of the fee. */
export async function creditRegistrationFee(tx: Prisma.TransactionClient, split: { card: number; revenue: number }): Promise<void> {
  if (split.card > 0) await tx.platformWallet.upsert({ where: { type: 'CardCost' }, update: { balance: { increment: split.card } }, create: { type: 'CardCost', balance: split.card } })
  if (split.revenue > 0) await tx.platformWallet.upsert({ where: { type: 'Revenue' }, update: { balance: { increment: split.revenue } }, create: { type: 'Revenue', balance: split.revenue } })
}

/**
 * Takes what the customer still owes of their registration fee out of one saving, inside the saving's own transaction.
 * `available` is what the saving would otherwise add to the plan (after the platform fee). Returns the amount taken;
 * the caller credits the plan with that much less. The part is filed as `<saving ref>-REG` (registrationRefOf), so the
 * nightly notification safety net can tell how much of that saving went to the fee. Does nothing for a customer who owes nothing.
 */
export async function takeRegistrationFee(
  tx: Prisma.TransactionClient,
  i: { customerId: string; agentId: string; planId: string; available: number; ref: string },
): Promise<number> {
  const c = await tx.customer.findUnique({ where: { id: i.customerId }, select: { registrationFeeOwed: true, customerId: true, agentId: true, firstName: true, lastName: true } })
  const owed = money(c?.registrationFeeOwed ?? 0)
  const take = registrationTake(owed, i.available)
  if (!c || take <= 0) return 0
  // Only one saving may move the debt from the value this part was worked out against.
  const moved = await tx.customer.updateMany({ where: { id: i.customerId, registrationFeeOwed: c.registrationFeeOwed }, data: { registrationFeeOwed: money(owed - take) } })
  if (moved.count !== 1) throw new Error('FEE_STATE_CHANGED')
  const req = await tx.customerRequest.findFirst({ where: { customerCode: c.customerId }, select: { registrationFee: true } })
  await creditRegistrationFee(tx, registrationSplit(req?.registrationFee ?? REGISTRATION_FEE, owed, take))
  await tx.transaction.create({
    data: {
      ref: registrationRefOf(i.ref), agentId: i.agentId, customerId: i.customerId, planId: i.planId,
      type: 'registration_savings', amount: take, method: 'Savings', status: 'Done',
      note: owed - take > 0 ? `${formatNaira(money(owed - take))} of the registration fee still owed` : 'Registration fee fully paid',
    },
  })
  // notify: registrationFeePaid — only on the saving that clears the debt (the conditional update above makes that one saving)
  if (money(owed - take) <= 0) await notify(tx, notifications.registrationFeePaid({ customerId: i.customerId, agentId: c.agentId, customerName: `${c.firstName} ${c.lastName}` }))
  return take
}
