// How report rows are grouped. Pure. Values audited from the writers on 2026-12-05:
//
// Transaction.type            written by                                   in the reports as
//   saving                    agent saving routes, customer-settle,        a deposit into a plan
//                             auto-debit-credit, wallet-rates
//   registration              customer-request (fee, method Savings|Wallet) registration fee received
//   registration_savings      registration-fee (fee taken out of savings)   not a deposit (part of a saving)
//   enrolment                 customer-request, customers/plan (amount 0)   not money
//   redemption, interest      redemption-complete, redemption-interest-ops  read from EarlyRedemption instead
//   fee_refund                fee-refund (method Adjustment)                funds-held rebuild only
//   ajo_contribution          ajo-settle                                     Ajo is its own product: not a plan deposit
//   wallet_funding, disbursement, repayment, commission_payout             agent wallet / loans: not savings
//
// Transaction.method on savings: 'Cash' | 'cash' (agent), 'Transfer' (Moniepoint / staff by hand),
// 'Paystack' (card, Paystack transfer, auto-debit). paidByAgentId set = an agent paid into an online plan.
//
// EarlyRedemption.status: Pending → AgentApproved → AwaitingOTP / TokenValidated → Processing → Finalizing →
// Approved (paid). Rejected, Cancelled end it unpaid.

export type SaverKind = 'cash' | 'online'
export type DepositMethod = 'cash' | 'transfer' | 'agentPaid' | 'card' | 'other'
export type RedemptionGroup = 'paid' | 'waiting' | 'rejected'

export const DEPOSIT_TYPES: readonly string[] = ['saving']
export const REGISTRATION_FEE_TYPE = 'registration'

export const METHOD_LABEL: Record<DepositMethod, string> = {
  cash: 'Cash collected by agent',
  transfer: 'Bank transfer',
  agentPaid: 'Agent paid for online saver',
  card: 'Card / auto-debit',
  other: 'Other',
}

/** For one-line lists. */
export const METHOD_SHORT: Record<DepositMethod, string> = { cash: 'Cash', transfer: 'Transfer', agentPaid: 'Agent paid', card: 'Card', other: 'Other' }

export function saverKind(customerType: string | null): SaverKind {
  return customerType === 'online' ? 'online' : 'cash'
}

export function depositMethod(t: { type: string; method: string | null; paidByAgentId: string | null }): DepositMethod {
  if (t.paidByAgentId) return 'agentPaid'
  const m = (t.method ?? 'cash').trim().toLowerCase()
  if (m === 'cash') return 'cash'
  if (m === 'transfer' || m === 'bank transfer') return 'transfer'
  if (m === 'paystack') return 'card'
  return 'other'
}

const WAITING = new Set(['Pending', 'AgentApproved', 'AwaitingOTP', 'TokenValidated', 'Processing', 'Finalizing'])

export function redemptionGroup(status: string): RedemptionGroup | 'other' {
  if (status === 'Approved') return 'paid'
  if (WAITING.has(status)) return 'waiting'
  if (status === 'Rejected' || status === 'Cancelled') return 'rejected'
  return 'other'
}
