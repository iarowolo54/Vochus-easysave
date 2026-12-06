// A customer's referral bonus balance (Customer.walletBalance — it only ever receives referral bonuses). Money leaves
// it three ways, each a conditional debit so a double tap can't spend it twice, with a CustomerWalletEntry row, an
// audit row and a notice in the same transaction:
//   • into one of their open plans — no fee, recorded as a 'referral_bonus' transaction (never a 'saving');
//   • online customers: to a bank account — a BonusWithdrawal the office pays by hand, or rejects (money back);
//   • cash customers: as cash from their agent, confirmed by the customer's code; the agent's wallet gets it back.
import type { PrismaClient } from '@prisma/client'
import { genTxnRef } from '@/lib/ref'
import { money } from '@/lib/money'
import { formatNaira } from '@/lib/format'
import { bankByCode } from '@/lib/banks'
import { cleanAccountName } from '@/lib/payout-account'
import { notifications, notify } from '@/lib/notifications'
import { creditOpenPlan, hasOpenRedemption, PlanClosedError } from '@/lib/redemption-balance'
import { confirmBonusPayoutCode } from '@/lib/bonus-payout-code'

export type BonusResult<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string }

const naira = (n: number) => formatNaira(n, { minor: !Number.isInteger(n) })

/** Why this amount can't come out of this balance, or null when it can. */
export function bonusDebitAllowed(balance: number, amount: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount.'
  if (money(amount) > money(balance)) return `You have ${naira(money(balance))} in your referral bonus.`
  return null
}

/** Plans the bonus may go into: the customer's own, open, not yet matured, and not Ajo (Ajo has its own rules). */
export function movablePlanWhere(customerId: string, now: Date) {
  return { customerId, status: 'Active', maturityDate: { gt: now }, cadence: { not: 'ajo' } }
}

export const MIN_BONUS_WITHDRAWAL = 100

/** A bank withdrawal: the balance rule, plus a ₦100 floor so staff aren't paying out kobo by hand. */
export function withdrawalAmountError(balance: number, amount: number): string | null {
  const bad = bonusDebitAllowed(balance, amount)
  if (bad && bad !== 'Enter an amount.') return amount < MIN_BONUS_WITHDRAWAL ? `The smallest withdrawal is ${naira(MIN_BONUS_WITHDRAWAL)}.` : bad
  if (bad) return bad
  return money(amount) < MIN_BONUS_WITHDRAWAL ? `The smallest withdrawal is ${naira(MIN_BONUS_WITHDRAWAL)}.` : null
}

export { accountNameMatches } from '@/lib/account-name-match'

class Short extends Error {}
class Blocked extends Error {}
const SHORT = (balance: number) => ({ ok: false as const, status: 409, error: `You have ${naira(money(balance))} in your referral bonus.` })

/** Take `amount` off the balance only if it's all there; returns the balance after, or throws Short. */
async function debit(tx: Pick<PrismaClient, 'customer'>, customerId: string, amount: number): Promise<number> {
  const taken = await tx.customer.updateMany({ where: { id: customerId, walletBalance: { gte: amount } }, data: { walletBalance: { decrement: amount } } })
  if (taken.count !== 1) throw new Short()
  const after = await tx.customer.findUnique({ where: { id: customerId }, select: { walletBalance: true } })
  return money(after?.walletBalance ?? 0)
}

type Actor = { type: 'customer' | 'agent'; id: string; name: string }

export async function moveBonusToSavings(client: PrismaClient, input: { customerId: string; planId: string; amount: number; by: Actor }): Promise<BonusResult<{ balance: number }>> {
  const amount = money(Number(input.amount))
  const c = await client.customer.findUnique({ where: { id: input.customerId }, select: { id: true, agentId: true, status: true, walletBalance: true, firstName: true, lastName: true } })
  if (!c) return { ok: false, status: 404, error: 'Customer not found.' }
  if (c.status !== 'Active') return { ok: false, status: 403, error: 'This account isn’t active, so the bonus can’t be moved now.' }
  const bad = bonusDebitAllowed(c.walletBalance, amount)
  if (bad) return { ok: false, status: 400, error: bad }
  const plan = await client.savingsPlan.findFirst({ where: { id: input.planId, ...movablePlanWhere(c.id, new Date()) }, select: { id: true, goal: true } })
  if (!plan) return { ok: false, status: 404, error: 'Choose one of your open savings plans.' }

  try {
    const balance = await client.$transaction(async tx => {
      if (await hasOpenRedemption(tx, plan.id)) throw new Blocked()
      const after = await debit(tx, c.id, amount)
      const ref = genTxnRef('RBM')
      // notify: bonusMoved
      await creditOpenPlan(tx, plan.id, amount)
      await tx.transaction.create({ data: { ref, agentId: c.agentId, customerId: c.id, planId: plan.id, type: 'referral_bonus', amount, method: 'Referral bonus', status: 'Done', note: 'Moved from the referral bonus' } })
      await tx.customerWalletEntry.create({ data: { customerId: c.id, type: 'to_savings', amount, balanceAfter: after, ref, planId: plan.id, ...(input.by.type === 'agent' ? { agentId: input.by.id } : {}) } })
      await tx.auditLog.create({
        data: {
          action: 'referral_bonus_to_savings', entity: 'Customer', entityId: c.id, actorType: input.by.type, actorId: input.by.id, actorName: input.by.name,
          details: `${naira(amount)} of ${c.firstName} ${c.lastName}’s referral bonus moved into ${plan.goal} (${ref}); bonus left ${naira(after)}`,
        },
      })
      await notify(tx, notifications.bonusMoved({ ref, customerId: c.id, amount, planGoal: plan.goal }))
      return after
    })
    return { ok: true, balance }
  } catch (e) {
    if (e instanceof Short) return SHORT((await client.customer.findUnique({ where: { id: c.id }, select: { walletBalance: true } }))?.walletBalance ?? 0)
    if (e instanceof PlanClosedError) return { ok: false, status: 409, error: 'This plan has ended or closed. Choose another plan.' }
    if (e instanceof Blocked) return { ok: false, status: 409, error: 'This plan has a redemption waiting, so the bonus can’t go into it yet. Choose another plan.' }
    throw e
  }
}

export async function requestBonusWithdrawal(
  client: PrismaClient, input: { customerId: string; amount: number; bankCode: unknown; accountNumber: unknown; accountName: unknown },
): Promise<BonusResult<{ balance: number; ref: string }>> {
  const amount = money(Number(input.amount))
  const c = await client.customer.findUnique({ where: { id: input.customerId }, select: { id: true, type: true, status: true, walletBalance: true, firstName: true, lastName: true } })
  if (!c) return { ok: false, status: 404, error: 'Customer not found.' }
  if (c.type !== 'online') return { ok: false, status: 403, error: 'Ask your agent to pay out your bonus.' }
  if (c.status !== 'Active') return { ok: false, status: 403, error: 'Your account isn’t active, so the bonus can’t be withdrawn now.' }
  const bad = withdrawalAmountError(c.walletBalance, amount)
  if (bad) return { ok: false, status: 400, error: bad }
  const bank = bankByCode(input.bankCode)
  const accountNumber = String(input.accountNumber ?? '')
  if (!bank || !/^\d{10}$/.test(accountNumber)) return { ok: false, status: 400, error: 'Choose your bank and enter your 10-digit account number.' }
  const accountName = cleanAccountName(input.accountName)
  if (!accountName) return { ok: false, status: 400, error: 'Enter the account name exactly as it is on the bank account.' }

  try {
    return await client.$transaction(async tx => {
      const after = await debit(tx, c.id, amount)
      const ref = genTxnRef('RBW')
      // notify: none — the office acts next; the customer sees it as Waiting on their referral page
      const w = await tx.bonusWithdrawal.create({ data: { ref, customerId: c.id, amount, bankCode: bank.code, bankName: bank.name, accountNumber, accountName } })
      await tx.customerWalletEntry.create({ data: { customerId: c.id, type: 'bank_withdrawal', amount, balanceAfter: after, ref, withdrawalId: w.id } })
      await tx.auditLog.create({
        data: {
          action: 'referral_bonus_withdrawal_requested', entity: 'BonusWithdrawal', entityId: w.id, actorType: 'customer', actorId: c.id, actorName: `${c.firstName} ${c.lastName}`,
          details: `${naira(amount)} referral bonus to ${bank.name} ****${accountNumber.slice(-4)} (${accountName}), ${ref}`,
        },
      })
      return { ok: true as const, balance: after, ref }
    })
  } catch (e) {
    if (e instanceof Short) return SHORT((await client.customer.findUnique({ where: { id: c.id }, select: { walletBalance: true } }))?.walletBalance ?? 0)
    throw e
  }
}

export async function decideBonusWithdrawal(
  client: PrismaClient, input: { id: string; decision: 'Paid' | 'Rejected'; note?: string; admin: { id?: string; name: string; type: string } },
): Promise<BonusResult> {
  const w = await client.bonusWithdrawal.findUnique({ where: { id: input.id }, select: { id: true, ref: true, customerId: true, amount: true, status: true, customer: { select: { firstName: true, lastName: true } } } })
  if (!w) return { ok: false, status: 404, error: 'Withdrawal not found.' }
  if (w.status !== 'Pending') return { ok: false, status: 409, error: 'This withdrawal has already been decided.' }
  const note = (input.note ?? '').trim().slice(0, 300)
  if (input.decision === 'Rejected' && !note) return { ok: false, status: 400, error: 'Say why it was rejected.' }
  const who = `${w.customer.firstName} ${w.customer.lastName}`

  return client.$transaction(async tx => {
    // only when this call claimed it:
    // notify: bonusWithdrawalPaid, bonusWithdrawalRejected
    const claimed = await tx.bonusWithdrawal.updateMany({
      where: { id: w.id, status: 'Pending' },
      data: { status: input.decision, decidedAt: new Date(), decidedBy: input.admin.name, adminNote: note || null },
    })
    if (claimed.count !== 1) return { ok: false as const, status: 409, error: 'This withdrawal has already been decided.' }
    if (input.decision === 'Rejected') {
      const back = await tx.customer.update({ where: { id: w.customerId }, data: { walletBalance: { increment: w.amount } }, select: { walletBalance: true } })
      await tx.customerWalletEntry.create({ data: { customerId: w.customerId, type: 'withdrawal_returned', amount: w.amount, balanceAfter: money(back.walletBalance), ref: `${w.ref}-R`, withdrawalId: w.id } })
      await notify(tx, notifications.bonusWithdrawalRejected({ id: w.id, customerId: w.customerId, amount: w.amount, reason: note }))
    } else {
      await notify(tx, notifications.bonusWithdrawalPaid({ id: w.id, customerId: w.customerId, amount: w.amount }))
    }
    await tx.auditLog.create({
      data: {
        action: input.decision === 'Paid' ? 'referral_bonus_withdrawal_paid' : 'referral_bonus_withdrawal_rejected', entity: 'BonusWithdrawal', entityId: w.id,
        actorType: input.admin.type, actorId: input.admin.id, actorName: input.admin.name,
        details: `${input.decision === 'Paid' ? 'Marked paid' : 'Rejected'}: ${naira(w.amount)} referral bonus for ${who} (${w.ref})${note ? `. Note: ${note}` : ''}${input.decision === 'Rejected' ? '. Money returned to their referral bonus.' : ''}`,
      },
    })
    return { ok: true as const }
  })
}

export async function payOutCashBonus(
  client: PrismaClient, input: { customerId: string; agent: { id: string; name: string }; amount: number; resetId: string; code: string },
): Promise<BonusResult<{ balance: number }>> {
  const amount = money(Number(input.amount))
  const c = await client.customer.findFirst({ where: { id: input.customerId, agentId: input.agent.id }, select: { id: true, type: true, status: true, walletBalance: true, firstName: true, lastName: true } })
  if (!c) return { ok: false, status: 404, error: 'Customer not found.' }
  if (c.status !== 'Active') return { ok: false, status: 403, error: 'This customer’s account isn’t active, so the bonus can’t be paid out now.' }
  if (c.type !== 'offline') return { ok: false, status: 403, error: 'Online customers withdraw their bonus themselves.' }
  const bad = bonusDebitAllowed(c.walletBalance, amount)
  if (bad) return { ok: false, status: 400, error: bad.replace('You have', 'They have').replace('your referral', 'their referral') }
  if (!(await confirmBonusPayoutCode(c.id, amount, input.resetId, String(input.code ?? '')))) {
    return { ok: false, status: 400, error: 'That code didn’t work or has expired. Check it, or send a new one.' }
  }

  try {
    const balance = await client.$transaction(async tx => {
      const after = await debit(tx, c.id, amount)
      const ref = genTxnRef('RBC')
      const agentAfter = await tx.agent.update({ where: { id: input.agent.id }, data: { walletBalance: { increment: amount } }, select: { walletBalance: true } })
      // A line in the agent's transaction history for the wallet money they got back. No plan: savings are untouched.
      await tx.transaction.create({
        data: {
          ref, agentId: input.agent.id, customerId: c.id, type: 'referral_bonus_cash', amount, method: 'Cash', status: 'Done',
          walletAfter: money(agentAfter.walletBalance), note: `Referral bonus paid in cash to ${c.firstName} ${c.lastName}; your wallet got ${naira(amount)} back`,
        },
      })
      await tx.customerWalletEntry.create({ data: { customerId: c.id, type: 'cash_payout', amount, balanceAfter: after, ref, agentId: input.agent.id } })
      await tx.auditLog.create({
        data: {
          action: 'referral_bonus_cash_payout', entity: 'Customer', entityId: c.id, actorType: 'agent', actorId: input.agent.id, actorName: input.agent.name,
          details: `${input.agent.name} paid ${c.firstName} ${c.lastName} ${naira(amount)} referral bonus in cash (${ref}), confirmed by the customer’s code; the agent’s wallet got ${naira(amount)} back`,
        },
      })
      await notify(tx, notifications.bonusPaidOut({ ref, customerId: c.id, agentId: input.agent.id, customerName: `${c.firstName} ${c.lastName}`, amount }))
      return after
    })
    return { ok: true, balance }
  } catch (e) {
    if (e instanceof Short) return { ...SHORT((await client.customer.findUnique({ where: { id: c.id }, select: { walletBalance: true } }))?.walletBalance ?? 0), error: 'Their referral bonus changed. Check the amount and try again.' }
    throw e
  }
}
