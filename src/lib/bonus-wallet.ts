// A customer's referral bonus balance (Customer.walletBalance — it only ever receives referral bonuses). Money leaves
// it two ways, each a conditional debit so a double tap can't spend it twice, with a CustomerWalletEntry row, an
// audit row and a notice in the same transaction. It can't be moved into savings (owner, 2026-12-06: too confusing).
//   • online customers: to a bank account — a BonusWithdrawal the office pays by hand, or rejects (money back);
//   • cash customers: as cash from their agent, confirmed by the customer's code; the agent's wallet gets it back.
import type { PrismaClient } from '@prisma/client'
import { genTxnRef } from '@/lib/ref'
import { money } from '@/lib/money'
import { formatNaira } from '@/lib/format'
import { bankByCode } from '@/lib/banks'
import { cleanAccountName } from '@/lib/payout-account'
import { notifications, notify } from '@/lib/notifications'
import { confirmBonusPayoutCode } from '@/lib/bonus-payout-code'
import { bankUsedByOtherWinner, blockWinnerDevice } from '@/lib/spin-device'

export type BonusResult<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string }

const naira = (n: number) => formatNaira(n, { minor: !Number.isInteger(n) })

/** Why this amount can't come out of this balance, or null when it can. */
export function bonusDebitAllowed(balance: number, amount: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount.'
  if (money(amount) > money(balance)) return `You have ${naira(money(balance))} in your referral bonus.`
  return null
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
class SharedBank extends Error {}

/** Shown when a Spin & Win winner uses a bank account another winner already used (one prize per bank account). */
export const SHARED_BANK_ERROR = 'This bank account has already received a Spin & Win prize for another Vochus account. Use a bank account in your own name.'
const SHORT = (balance: number) => ({ ok: false as const, status: 409, error: `You have ${naira(money(balance))} in your referral bonus.` })

/** Take `amount` off the balance only if it's all there; returns the balance after, or throws Short. */
async function debit(tx: Pick<PrismaClient, 'customer'>, customerId: string, amount: number): Promise<number> {
  const taken = await tx.customer.updateMany({ where: { id: customerId, walletBalance: { gte: amount } }, data: { walletBalance: { decrement: amount } } })
  if (taken.count !== 1) throw new Short()
  const after = await tx.customer.findUnique({ where: { id: customerId }, select: { walletBalance: true } })
  return money(after?.walletBalance ?? 0)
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
      // Checked inside the transaction so two winners asking at the same moment can't both get through.
      if (await bankUsedByOtherWinner(tx, c.id, bank.code, accountNumber, ['Pending', 'Paid'])) throw new SharedBank()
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
    if (e instanceof SharedBank) {
      await blockWinnerDevice(client, c.id, `${c.firstName} ${c.lastName} asked to send bonus money to ${bank.name} ****${accountNumber.slice(-4)}, which another Spin & Win winner already used`)
      await client.auditLog.create({
        data: {
          action: 'spin_bank_shared_refused', entity: 'Customer', entityId: c.id, actorType: 'customer', actorId: c.id, actorName: `${c.firstName} ${c.lastName}`,
          details: `Bonus withdrawal of ${naira(amount)} refused: ${bank.name} ****${accountNumber.slice(-4)} already received another Spin & Win winner's prize`,
        },
      })
      return { ok: false, status: 409, error: SHARED_BANK_ERROR }
    }
    throw e
  }
}

export async function decideBonusWithdrawal(
  client: PrismaClient, input: { id: string; decision: 'Paid' | 'Rejected'; note?: string; admin: { id?: string; name: string; type: string } },
): Promise<BonusResult> {
  const w = await client.bonusWithdrawal.findUnique({ where: { id: input.id }, select: { id: true, ref: true, customerId: true, amount: true, status: true, bankCode: true, accountNumber: true, customer: { select: { firstName: true, lastName: true } } } })
  if (!w) return { ok: false, status: 404, error: 'Withdrawal not found.' }
  if (w.status !== 'Pending') return { ok: false, status: 409, error: 'This withdrawal has already been decided.' }
  const note = (input.note ?? '').trim().slice(0, 300)
  if (input.decision === 'Rejected' && !note) return { ok: false, status: 400, error: 'Say why it was rejected.' }
  const who = `${w.customer.firstName} ${w.customer.lastName}`
  // Second check for one prize per bank account: two requests could have been waiting at once.
  if (input.decision === 'Paid' && await bankUsedByOtherWinner(client, w.customerId, w.bankCode, w.accountNumber, ['Paid'])) {
    return { ok: false, status: 409, error: 'Another Spin & Win winner has already been paid to this bank account. Reject this one instead.' }
  }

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
