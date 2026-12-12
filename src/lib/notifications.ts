// In-app notifications: the ONE catalogue. Every notification an agent or customer can see is built here, with fixed
// wording from typed facts, so no code, OTP or password can ever end up in one.
//
// How to use it (see .claude/rules/backend-api.md, enforced by tests/notification-coverage.test.ts):
//   inside the same transaction as the change:   await notify(tx, notifications.collectionPaid({...}))
//   or, for a batch $transaction([...ops]):      ...notificationOps(prisma, notifications.collectionPaid({...}))
// Writes are upserts on dedupeKey that never overwrite, so a retry, a webhook replay or the nightly safety net
// (src/lib/notification-sweep.ts) can't create a duplicate.
import type { Prisma } from '@prisma/client'
import { displayName, formatNaira, formatTime } from '@/lib/format'
import { receiptHref } from '@/lib/hand-receipt'
import { paidByLine } from '@/lib/agent-payment'
import { monthLabel } from '@/lib/agent-award-rules'

export type RecipientType = 'agent' | 'customer'
export interface Recipient { type: RecipientType; id: string }

export type NotificationKind =
  | 'saving_received' | 'online_saving_by_transfer'
  | 'collection_requested' | 'collection_wanted' | 'collection_approved' | 'collection_paid' | 'collection_paid_agent'
  | 'collection_declined' | 'collection_declined_agent'
  | 'wallet_funded' | 'withdrawal_paid' | 'withdrawal_declined'
  | 'plan_ending_soon' | 'plan_ended' | 'plans_ending_this_week'
  | 'plan_uncollected' | 'uncollected_this_week'
  | 'ajo_joined' | 'ajo_started' | 'ajo_paid' | 'ajo_paid_agent' | 'ajo_round_out' | 'ajo_due' | 'ajo_late' | 'ajo_replaced'
  | 'new_phone'
  | 'customer_request_approved' | 'customer_request_denied' | 'customer_request_needs_funds'
  | 'customer_photo_approved' | 'customer_photo_rejected' | 'customer_photo_requested'
  | 'own_photo_requested' | 'own_photo_approved' | 'own_photo_rejected'
  | 'agent_upgrade_approved' | 'became_agent' | 'agent_upgrade_denied'
  | 'fee_refunded' | 'commission_returned'
  | 'support_reply'
  | 'monthly_award_paid' | 'agent_of_the_month'
  | 'withdrawal_requested' | 'transfer_in_review' | 'transfer_not_received' | 'auto_debit_failed'
  | 'document_approved' | 'document_rejected' | 'registration_fee_paid' | 'registration_fee_paid_agent'
  | 'referral_bonus_earned' | 'bonus_withdrawal_paid' | 'bonus_withdrawal_rejected' | 'bonus_paid_out' | 'bonus_paid_out_agent'
  | 'spin_prize_won'

export interface NotificationEvent {
  recipient: Recipient
  kind: NotificationKind
  title: string
  body?: string
  href: string
  dedupeKey: string
  /** When it happened, if not now (the nightly safety net back-dates what it fills in). */
  at?: Date
}

/** ₦2,000 for whole naira, ₦150.10 when there is kobo. */
const naira = (n: number) => formatNaira(n, Number.isInteger(n) ? { minor: false } : {})
const name = (s: string) => displayName(s)
const shortDay = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const customer = (id: string): Recipient => ({ type: 'customer', id })
const agent = (id: string): Recipient => ({ type: 'agent', id })

/** Who paid on a payment intent: the agent for their own top-up, otherwise the customer. Null when neither is on it. */
export function reviewRecipient(i: { actorType: string; agentId: string | null; customerId: string | null }): Recipient | null {
  if (i.actorType === 'agent') return i.agentId ? agent(i.agentId) : null
  return i.customerId ? customer(i.customerId) : null
}

type CollectionFacts = { id: string; customerId: string; agentId: string; customerName: string; amount: number }

export const notifications = {
  /** The agent reached the monthly target and the bonus was added to their commission (src/lib/agent-award.ts). */
  monthlyAwardPaid(f: { awardId: string; agentId: string; amount: number; count: number; period: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'monthly_award_paid', title: `You earned a ${naira(f.amount)} monthly bonus`,
      body: `${f.count} of your customers started saving in ${monthLabel(f.period)}. It's in your commission.`,
      href: '/dashboard/commission', dedupeKey: `monthly-award:${f.awardId}`,
    }]
  },

  /** The agent had the most customers start saving last month. */
  agentOfTheMonth(f: { agentId: string; period: string; count: number }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'agent_of_the_month', title: `You're Agent of the Month for ${monthLabel(f.period)}`,
      body: `${f.count} of your customers started saving, the most of any agent. Well done!`,
      href: '/dashboard#agent-of-the-month', dedupeKey: `agent-of-month:${f.period}`,
    }]
  },

  /** The super admin approved a cash saver the agent submitted. */
  customerRequestApproved(f: { id: string; agentId: string; customerName: string; customerCode: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_request_approved', title: `${name(f.customerName)} was approved`,
      body: `Customer ID ${f.customerCode}. You can record their savings now.`, href: '/dashboard/customers/requests', dedupeKey: `customer-request-approved:${f.id}`,
    }]
  },

  /** Denied. The reason stays on the request; a request can be denied again after a resend, hence the time in the key. */
  customerRequestDenied(f: { id: string; agentId: string; customerName: string; decidedAt: Date }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_request_denied', title: `${name(f.customerName)} was denied`,
      body: 'See what to work on, then send it again.', href: '/dashboard/customers/requests', dedupeKey: `customer-request-denied:${f.id}:${f.decidedAt.getTime()}`,
    }]
  },

  /** The super admin approved a customer photo the agent took. Saving for them works again (photo deadline). */
  customerPhotoApproved(f: { id: string; agentId: string; customerName: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_photo_approved', title: `${name(f.customerName)}’s photo was approved`,
      body: 'Saving for them works again.', href: '/dashboard/customers', dedupeKey: `customer-photo-approved:${f.id}`,
    }]
  },

  /** Rejected. The reason stays on the request and shows on the customer, never in the notification. */
  customerPhotoRejected(f: { id: string; agentId: string; customerName: string; decidedAt: Date }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_photo_rejected', title: `${name(f.customerName)}’s photo was rejected`,
      body: 'See why, then take a new photo.', href: '/dashboard/customers', dedupeKey: `customer-photo-rejected:${f.id}:${f.decidedAt.getTime()}`,
    }]
  },

  /** The office wants a new photo of a customer who has one. The reason shows on the customer, never in the notification. */
  customerPhotoRequested(f: { id: string; agentId: string; customerName: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_photo_requested', title: `Take a new photo of ${name(f.customerName)}`,
      body: 'The office needs a new photo. Open the customer to see why.', href: '/dashboard/customers', dedupeKey: `customer-photo-requested:${f.id}`,
    }]
  },

  /** The office wants a new photo of the agent themselves. The reason shows in the app, never in the notification. */
  ownPhotoRequested(f: { id: string; agentId: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'own_photo_requested', title: 'Take a new photo of yourself',
      body: 'The office needs a new photo for your account. Open Settings to see why.', href: '/dashboard/settings', dedupeKey: `own-photo-requested:${f.id}`,
    }]
  },

  /** The office approved the agent's new photo; it is now their account photo. */
  ownPhotoApproved(f: { id: string; agentId: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'own_photo_approved', title: 'Your new photo was approved',
      body: 'It is now your account photo.', href: '/dashboard/settings', dedupeKey: `own-photo-approved:${f.id}`,
    }]
  },

  /** The office rejected the agent's new photo. Rejections can repeat on one request, hence the time in the key. */
  ownPhotoRejected(f: { id: string; agentId: string; decidedAt: Date }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'own_photo_rejected', title: 'Your new photo was rejected',
      body: 'Open Settings to see why, then take another.', href: '/dashboard/settings', dedupeKey: `own-photo-rejected:${f.id}:${f.decidedAt.getTime()}`,
    }]
  },

  /** Approval stopped because the wallet can't cover the fee. Nothing is recorded to rebuild this from, so the sweep can't refill it. */
  customerRequestNeedsFunds(f: { id: string; agentId: string; customerName: string; fee: number; dayKey: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'customer_request_needs_funds', title: `Top up to get ${name(f.customerName)} approved`,
      body: `Your wallet needs ${naira(f.fee)} for the registration fee.`, href: '/dashboard/wallet', dedupeKey: `customer-request-funds:${f.id}:${f.dayKey}`,
    }]
  },

  /** Approved: the requesting agent hears, and the person hears on their NEW agent account (their customer account is closed). */
  agentUpgradeApproved(f: { id: string; agentId: string; newAgentId: string; customerName: string; newAgentCode: string }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'agent_upgrade_approved', title: `${name(f.customerName)} is now an agent`,
      body: `Agent ID ${f.newAgentCode}.`, href: '/dashboard/customers/requests?tab=agents', dedupeKey: `agent-upgrade-approved:${f.id}`,
    }, {
      recipient: agent(f.newAgentId), kind: 'became_agent', title: 'Welcome, you’re now an agent',
      body: `Your agent ID is ${f.newAgentCode}. Upload your documents to start working.`, href: '/dashboard/documents', dedupeKey: `became-agent:${f.id}`,
    }]
  },

  /** Turned down. The reason stays on the request; it can be resent and turned down again, hence the time in the key.
   *  Only the agent hears: the customer wasn't part of the request. */
  agentUpgradeDenied(f: { id: string; agentId: string; customerName: string; decidedAt: Date }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'agent_upgrade_denied', title: `${name(f.customerName)} wasn’t approved as an agent`,
      body: 'See what to work on, then send it again.', href: '/dashboard/customers/requests?tab=agents', dedupeKey: `agent-upgrade-denied:${f.id}:${f.decidedAt.getTime()}`,
    }]
  },

  /** Money reached a plan. The agent also hears about it when one of their online customers paid by bank transfer. */
  savingsReceived(f: { ref: string; customerId: string; agentId: string; customerName: string; planGoal: string; amount: number; fee?: number; registrationFee?: number; onlineTransfer: boolean; paidByAgent?: string | null }): NotificationEvent[] {
    const fee = f.fee && f.fee > 0 ? f.fee : 0
    const reg = f.registrationFee && f.registrationFee > 0 ? f.registrationFee : 0
    const byAgent = f.paidByAgent ? `${paidByLine(f.paidByAgent)}.` : ''
    const added = `${naira(Math.max(0, Math.round((f.amount - fee - reg) * 100) / 100))} was added to your balance.`
    const out: NotificationEvent[] = [{
      recipient: customer(f.customerId), kind: 'saving_received', title: `${naira(f.amount)} saved into ${f.planGoal}`,
      body: [fee ? `${naira(fee)} was the platform fee.` : '', reg ? `${naira(reg)} went to your registration fee.` : '', fee || reg ? added : '', byAgent].filter(Boolean).join(' ') || undefined,
      href: receiptHref(f.ref), dedupeKey: `saving:${f.ref}`,
    }]
    if (f.onlineTransfer) out.push({
      recipient: agent(f.agentId), kind: 'online_saving_by_transfer', title: `${name(f.customerName)} saved ${naira(f.amount)} by transfer`,
      href: '/dashboard/customers', dedupeKey: `saving-agent:${f.ref}`,
    })
    return out
  },

  /** A collection was asked for. When the customer asked, their agent is told it's waiting for them. */
  collectionRequested(f: CollectionFacts & { byCustomer: boolean }): NotificationEvent[] {
    const out: NotificationEvent[] = [{
      recipient: customer(f.customerId), kind: 'collection_requested', title: 'Your redemption request was sent',
      body: `${naira(f.amount)} will be paid once it’s approved.`, href: '/customer/redeem', dedupeKey: `collection-requested:${f.id}`,
    }]
    if (f.byCustomer) out.push({
      recipient: agent(f.agentId), kind: 'collection_wanted', title: `${name(f.customerName)} wants to redeem ${naira(f.amount)}`,
      href: '/dashboard/redeem', dedupeKey: `collection-wanted:${f.id}`,
    })
    return out
  },

  /** The agent approved (or confirmed the customer's code); the office pays next. */
  collectionApproved(f: CollectionFacts): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'collection_approved', title: 'Your redemption was approved',
      body: 'The office is now paying it.', href: '/customer/redeem', dedupeKey: `collection-approved:${f.id}`,
    }]
  },

  /** The payout is done. */
  collectionPaid(f: CollectionFacts): NotificationEvent[] {
    return [
      { recipient: customer(f.customerId), kind: 'collection_paid', title: `${naira(f.amount)} has been paid to you`, href: '/customer/redeem', dedupeKey: `collection-paid:${f.id}` },
      { recipient: agent(f.agentId), kind: 'collection_paid_agent', title: `${name(f.customerName)}’s redemption of ${naira(f.amount)} was paid`, href: '/dashboard/redeem', dedupeKey: `collection-paid-agent:${f.id}` },
    ]
  },

  /** byAgent: the agent declined it themselves, so only the customer is told. */
  collectionDeclined(f: CollectionFacts & { reason?: string | null; byAgent?: boolean }): NotificationEvent[] {
    const why = f.reason?.trim() ? `Reason: ${f.reason.trim()}` : undefined
    const out: NotificationEvent[] = [
      { recipient: customer(f.customerId), kind: 'collection_declined', title: 'Your redemption request was declined', body: why, href: '/customer/redeem', dedupeKey: `collection-declined:${f.id}` },
    ]
    if (!f.byAgent) out.push({ recipient: agent(f.agentId), kind: 'collection_declined_agent', title: `${name(f.customerName)}’s redemption request was declined`, body: why, href: '/dashboard/redeem', dedupeKey: `collection-declined-agent:${f.id}` })
    return out
  },

  walletFunded(f: { agentId: string; amount: number; ref: string }): NotificationEvent[] {
    return [{ recipient: agent(f.agentId), kind: 'wallet_funded', title: `${naira(f.amount)} added to your wallet`, href: '/dashboard/wallet', dedupeKey: `wallet:${f.ref}` }]
  },

  /** The agent asked to withdraw commission; the office reviews it next. */
  withdrawalRequested(f: { id: string; agentId: string; amount: number }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'withdrawal_requested', title: `Your withdrawal of ${naira(f.amount)} is being reviewed`,
      body: 'We’ll tell you when it’s paid.', href: '/dashboard/withdraw', dedupeKey: `withdrawal-requested:${f.id}`,
    }]
  },

  /** A payment (bank transfer or card) arrived but couldn't be credited, so the office checks it by hand. Never the reason. */
  transferInReview(f: { ref: string; recipient: Recipient; amount: number }): NotificationEvent[] {
    return [{
      recipient: f.recipient, kind: 'transfer_in_review', title: `We’re checking your ${naira(f.amount)} payment`,
      body: 'It arrived but needs a quick check by the office before it’s added. You don’t need to pay again.',
      href: f.recipient.type === 'agent' ? '/dashboard/wallet' : '/customer/transactions', dedupeKey: `transfer-review:${f.ref}`,
    }]
  },

  /** A bank transfer request closed (after the late-arrival allowance) with no money matched to it. Written by the nightly job. */
  transferNotReceived(f: { ref: string; recipient: Recipient; amount: number }): NotificationEvent[] {
    return [{
      recipient: f.recipient, kind: 'transfer_not_received', title: `Your ${naira(f.amount)} transfer didn’t reach us`,
      body: 'The time to pay ran out. If you sent the money, message Vochus Support with your receipt.',
      href: f.recipient.type === 'agent' ? '/dashboard/support' : '/customer/chat?with=vochus', dedupeKey: `transfer-not-received:${f.ref}`,
    }]
  },

  /** An automatic card debit failed. Never the card or the bank's words. One per attempt. */
  autoDebitFailed(f: { reference: string; customerId: string; planGoal: string; amount: number; paused: boolean }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'auto_debit_failed',
      title: f.paused ? `Automatic saving into ${f.planGoal} is paused` : `Your ${naira(f.amount)} automatic saving didn’t go through`,
      body: f.paused ? 'Your card couldn’t be charged. Set it up again with a working card to keep saving automatically.' : `We couldn’t charge your card for ${f.planGoal}. We’ll try again next time.`,
      href: '/customer/dashboard', dedupeKey: `auto-debit-failed:${f.reference}`,
    }]
  },

  /** The office approved one of the agent's documents; allApproved when it was the last one. Keyed on the upload, so a re-upload is a new notice. */
  documentApproved(f: { docId: string; agentId: string; label: string; uploadedAt: Date; allApproved: boolean }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'document_approved',
      title: f.allApproved ? 'All your documents are approved' : `Your ${f.label} was approved`,
      body: f.allApproved ? 'Your account is fully active.' : undefined,
      href: '/dashboard/documents', dedupeKey: `doc-approved:${f.docId}:${f.uploadedAt.getTime()}`,
    }]
  },

  /** Rejected. The reason stays on the document and shows on the Documents page, never in the notification.
   *  No rejection time is stored, so the sweep can't refill this one. */
  documentRejected(f: { docId: string; agentId: string; label: string; uploadedAt: Date }): NotificationEvent[] {
    return [{
      recipient: agent(f.agentId), kind: 'document_rejected', title: `Send your ${f.label} again`,
      body: 'The office couldn’t accept it. Open Documents to see why.', href: '/dashboard/documents', dedupeKey: `doc-rejected:${f.docId}:${f.uploadedAt.getTime()}`,
    }]
  },

  /** A cash saver's registration fee, taken from their savings, is fully paid. The agent hears too (their reward waits on it). */
  registrationFeePaid(f: { customerId: string; agentId: string; customerName: string }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'registration_fee_paid', title: 'Your registration fee is fully paid',
      body: 'From now on, everything you save goes into your plan.', href: '/customer/transactions', dedupeKey: `reg-fee-paid:${f.customerId}`,
    }, {
      recipient: agent(f.agentId), kind: 'registration_fee_paid_agent', title: `${name(f.customerName)}’s registration fee is fully paid`,
      href: '/dashboard/customers', dedupeKey: `reg-fee-paid-agent:${f.customerId}`,
    }]
  },

  /** A Spin & Win prize, paid into the bonus balance when the winner signed up. */
  spinPrizeWon(f: { playId: string; customerId: string; amount: number }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'spin_prize_won', title: `Your Spin & Win prize of ${naira(f.amount)} is in`,
      body: 'You can send it to your bank now.', href: '/customer/referral', dedupeKey: `spin-prize:${f.playId}`,
    }]
  },

  /** The referrer's bonus, after the customer they referred made their first saving. */
  referralBonusEarned(f: { bonusId: string; referrerId: string; referredFirstName: string; amount: number }): NotificationEvent[] {
    return [{
      recipient: customer(f.referrerId), kind: 'referral_bonus_earned', title: `Your referral bonus of ${naira(f.amount)} is in`,
      body: `${name(f.referredFirstName)} made their first saving.`, href: '/customer/referral', dedupeKey: `referral-bonus:${f.bonusId}`,
    }]
  },



  bonusWithdrawalPaid(f: { id: string; customerId: string; amount: number }): NotificationEvent[] {
    return [{ recipient: customer(f.customerId), kind: 'bonus_withdrawal_paid', title: `Your referral bonus of ${naira(f.amount)} was sent to your bank`, href: '/customer/referral', dedupeKey: `bonus-withdrawal-paid:${f.id}` }]
  },

  bonusWithdrawalRejected(f: { id: string; customerId: string; amount: number; reason: string | null }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'bonus_withdrawal_rejected', title: `Your referral bonus withdrawal of ${naira(f.amount)} wasn’t paid`,
      body: `${f.reason ? `${f.reason} ` : ''}The money is back in your referral bonus.`, href: '/customer/referral', dedupeKey: `bonus-withdrawal-rejected:${f.id}`,
    }]
  },

  /** A cash customer took their referral bonus in cash from their agent; the agent's wallet got it back. */
  bonusPaidOut(f: { ref: string; customerId: string; agentId: string; customerName: string; amount: number }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'bonus_paid_out', title: `You collected ${naira(f.amount)} of your referral bonus`, href: '/customer/referral', dedupeKey: `bonus-paid-out:${f.ref}`,
    }, {
      recipient: agent(f.agentId), kind: 'bonus_paid_out_agent', title: `You paid ${name(f.customerName)} ${naira(f.amount)} referral bonus`,
      body: 'The same amount was added to your wallet.', href: '/dashboard/customers', dedupeKey: `bonus-paid-out-agent:${f.ref}`,
    }]
  },

  withdrawalPaid(f: { id: string; agentId: string; amount: number }): NotificationEvent[] {
    return [{ recipient: agent(f.agentId), kind: 'withdrawal_paid', title: `Your withdrawal of ${naira(f.amount)} was paid`, href: '/dashboard/withdraw', dedupeKey: `withdrawal-paid:${f.id}` }]
  },

  /** A platform fee that shouldn't have been charged went back onto the plan; the agent's share of it came back out. */
  feeRefunded(f: { ref: string; customerId: string; agentId: string | null; customerName: string; planGoal: string; fee: number; agentShare: number }): NotificationEvent[] {
    const out: NotificationEvent[] = [{
      recipient: customer(f.customerId), kind: 'fee_refunded', title: `${naira(f.fee)} platform fee refunded to ${f.planGoal}`,
      body: 'It has been added back to your balance.', href: receiptHref(f.ref), dedupeKey: `fee-refund:${f.ref}`,
    }]
    if (f.agentId && f.agentShare > 0) out.push({
      recipient: agent(f.agentId), kind: 'commission_returned', title: `${naira(f.agentShare)} commission returned: ${name(f.customerName)}’s fee was refunded`,
      body: 'The fee shouldn’t have applied to this customer, so your share of it came back out of your commission.',
      href: '/dashboard/commission', dedupeKey: `fee-refund-agent:${f.ref}`,
    })
    return out
  },

  withdrawalDeclined(f: { id: string; agentId: string; amount: number; reason?: string | null }): NotificationEvent[] {
    const why = f.reason?.trim() ? ` Reason: ${f.reason.trim()}` : ''
    return [{
      recipient: agent(f.agentId), kind: 'withdrawal_declined', title: `Your withdrawal of ${naira(f.amount)} was declined`,
      body: `The money is back in your commission.${why}`, href: '/dashboard/withdraw', dedupeKey: `withdrawal-declined:${f.id}`,
    }]
  },

  planEndingSoon(f: { planId: string; customerId: string; goal: string; maturityDate: Date }): NotificationEvent[] {
    return [{ recipient: customer(f.customerId), kind: 'plan_ending_soon', title: `Your ${f.goal} plan ends on ${shortDay(f.maturityDate)}`, href: '/customer/dashboard', dedupeKey: `plan-ending:${f.planId}` }]
  },

  planEnded(f: { planId: string; customerId: string; goal: string; ajo?: boolean }): NotificationEvent[] {
    if (f.ajo) return [{ recipient: customer(f.customerId), kind: 'plan_ended', title: `Your ${f.goal} money is ready`, body: 'Redeem it from Home.', href: '/customer/dashboard', dedupeKey: `plan-ended:${f.planId}` }]
    return [{ recipient: customer(f.customerId), kind: 'plan_ended', title: `Your ${f.goal} plan has ended`, body: 'You can redeem it now, or keep saving into it again from Home.', href: '/customer/dashboard', dedupeKey: `plan-ended:${f.planId}` }]
  },

  /** Every 7 days after a plan ends while money is still in it (the end day itself is planEnded). */
  planUncollected(f: { planId: string; customerId: string; goal: string; balance: number; week: number; ajo?: boolean }): NotificationEvent[] {
    return [{
      recipient: customer(f.customerId), kind: 'plan_uncollected', title: `${naira(f.balance)} is waiting in your ${f.goal} plan`,
      body: f.ajo ? 'Redeem your Ajo money from Home.' : 'Your plan has ended. Redeem your money, or keep saving into it again from Home.',
      href: '/customer/dashboard', dedupeKey: `plan-uncollected:${f.planId}:w${f.week}`,
    }]
  },

  /** Once a week: the agent's customers whose plans have ended with money still in them. */
  agentUncollected(f: { agentId: string; count: number; total: number; weekKey: string }): NotificationEvent[] {
    if (f.count <= 0) return []
    const title = f.count === 1 ? '1 customer hasn’t redeemed their money' : `${f.count} customers haven’t redeemed their money`
    return [{
      recipient: agent(f.agentId), kind: 'uncollected_this_week', title, body: `${naira(f.total)} is waiting in plans that have ended.`,
      href: '/dashboard/redeem', dedupeKey: `uncollected-agent:${f.agentId}:${f.weekKey}`,
    }]
  },

  /** Ajo: someone joined the agent's group. */
  ajoJoined(f: { memberId: string; agentId: string; groupId: string; groupName: string; memberName: string; count: number; size: number }): NotificationEvent[] {
    return [{ recipient: agent(f.agentId), kind: 'ajo_joined', title: `${name(f.memberName)} joined ${f.groupName}`, body: `${f.count} of ${f.size} members.`, href: `/dashboard/ajo/${f.groupId}`, dedupeKey: `ajo-joined:${f.memberId}` }]
  },

  /** Ajo: the group started; each member learns when they collect. */
  ajoStarted(f: { memberId: string; customerId: string; groupId: string; groupName: string; slotLabel: string; firstDue: string }): NotificationEvent[] {
    return [{ recipient: customer(f.customerId), kind: 'ajo_started', title: `${f.groupName} has started`, body: `You redeem in ${f.slotLabel}. The first payment is due ${f.firstDue}.`, href: `/customer/ajo/${f.groupId}`, dedupeKey: `ajo-started:${f.memberId}` }]
  },

  /** Ajo: a member's payment for a round was received. The agent hears about bank transfers (cash they took themselves). */
  ajoPaid(f: { ref: string; customerId: string; agentId: string; groupId: string; groupName: string; memberName: string; roundLabel: string; amount: number; byTransfer: boolean; at?: Date }): NotificationEvent[] {
    const out: NotificationEvent[] = [{ recipient: customer(f.customerId), kind: 'ajo_paid', title: `${naira(f.amount)} paid for ${f.groupName}`, body: f.roundLabel, href: `/customer/ajo/${f.groupId}`, dedupeKey: `ajo-paid:${f.ref}`, at: f.at }]
    if (f.byTransfer) out.push({ recipient: agent(f.agentId), kind: 'ajo_paid_agent', title: `${name(f.memberName)} paid ${naira(f.amount)} for ${f.groupName}`, body: f.roundLabel, href: `/dashboard/ajo/${f.groupId}`, dedupeKey: `ajo-paid-agent:${f.ref}`, at: f.at })
    return out
  },

  /** Ajo: everyone paid a round and its holder's money is ready to collect. */
  ajoRoundOut(f: { groupId: string; round: number; agentId: string; groupName: string; roundLabel: string; holderName: string; amount: number; at?: Date }): NotificationEvent[] {
    return [{ recipient: agent(f.agentId), kind: 'ajo_round_out', title: `${f.groupName}: ${f.roundLabel} is complete`, body: `${name(f.holderName)} can redeem ${naira(f.amount)}.`, href: `/dashboard/ajo/${f.groupId}`, dedupeKey: `ajo-out-agent:${f.groupId}:${f.round}`, at: f.at }]
  },

  /** Ajo: a member hasn't paid the open round and it is due (on the day, then weekly). */
  ajoDue(f: { memberId: string; customerId: string; groupId: string; groupName: string; round: number; roundLabel: string; amount: number; week: number }): NotificationEvent[] {
    return [{ recipient: customer(f.customerId), kind: 'ajo_due', title: `Your ${f.groupName} payment is due`, body: `Pay ${naira(f.amount)} for ${f.roundLabel}. The round pays out when everyone has paid.`, href: `/customer/ajo/${f.groupId}`, dedupeKey: `ajo-due:${f.memberId}:${f.round}:w${f.week}` }]
  },

  /** Ajo: tells the agent who is holding a due round up (on the day after it was due, then weekly). */
  ajoLate(f: { groupId: string; agentId: string; groupName: string; round: number; roundLabel: string; unpaid: number; week: number }): NotificationEvent[] {
    if (f.unpaid <= 0) return []
    const who = f.unpaid === 1 ? '1 member hasn’t paid' : `${f.unpaid} members haven’t paid`
    return [{ recipient: agent(f.agentId), kind: 'ajo_late', title: `${f.groupName}: ${who}`, body: `${f.roundLabel} can’t pay out until everyone has paid.`, href: `/dashboard/ajo/${f.groupId}`, dedupeKey: `ajo-late:${f.groupId}:${f.round}:w${f.week}` }]
  },

  /** Ajo: staff put someone in a member's place. Both people are told. */
  ajoReplaced(f: { memberId: string; newCustomerId: string; oldCustomerId: string; groupId: string; groupName: string; turnLabel: string; owed: number }): NotificationEvent[] {
    return [
      { recipient: customer(f.newCustomerId), kind: 'ajo_replaced', title: `You’ve joined ${f.groupName}`, body: `You redeem in ${f.turnLabel} and pay every turn from now on.`, href: `/customer/ajo/${f.groupId}`, dedupeKey: `ajo-replaced-in:${f.memberId}:${f.newCustomerId}` },
      { recipient: customer(f.oldCustomerId), kind: 'ajo_replaced', title: `You’re no longer in ${f.groupName}`, body: f.owed > 0 ? `The ${naira(f.owed)} you paid is due back to you when ${f.turnLabel} pays out.` : 'Someone else has taken your place.', href: '/customer/ajo', dedupeKey: `ajo-replaced-out:${f.memberId}:${f.oldCustomerId}` },
    ]
  },

  /** Once a day, only when there is something to say. */
  agentPlansEndingThisWeek(f: { agentId: string; count: number; dayKey: string }): NotificationEvent[] {
    if (f.count <= 0) return []
    const title = f.count === 1 ? '1 customer’s plan ends this week' : `${f.count} customers’ plans end this week`
    return [{ recipient: agent(f.agentId), kind: 'plans_ending_this_week', title, href: '/dashboard/redeem', dedupeKey: `plans-ending:${f.agentId}:${f.dayKey}` }]
  },

  /** Vochus Support wrote to the agent or customer. One per burst (src/lib/support-chat.ts). Never the message text. */
  supportReply(f: { messageId: string; recipient: Recipient }): NotificationEvent[] {
    return [{
      recipient: f.recipient, kind: 'support_reply', title: 'New message from Vochus Support', body: 'Open the chat to read it.',
      href: f.recipient.type === 'agent' ? '/dashboard/support' : '/customer/chat?with=vochus', dedupeKey: `support-reply:${f.messageId}`,
    }]
  },

  newPhone(f: { type: RecipientType; id: string; deviceSessionId: string; model?: string | null }): NotificationEvent[] {
    const what = f.model?.trim() ? `${f.model.trim()}. ` : ''
    return [{
      recipient: { type: f.type, id: f.id }, kind: 'new_phone', title: 'Your account was opened on a new phone',
      body: `${what}If this wasn’t you, call your agent or Vochus straight away.`,
      href: f.type === 'agent' ? '/dashboard/settings' : '/customer/settings', dedupeKey: `new-phone:${f.deviceSessionId}`,
    }]
  },
}

type NotificationClient = { notification: Pick<Prisma.TransactionClient['notification'], 'upsert'> }

function upsertArgs(e: NotificationEvent) {
  return {
    where: { dedupeKey: e.dedupeKey },
    update: {},
    create: {
      recipientType: e.recipient.type, recipientId: e.recipient.id, kind: e.kind, title: e.title, body: e.body ?? null, href: e.href, dedupeKey: e.dedupeKey,
      ...(e.at ? { createdAt: e.at } : {}),
    },
  }
}

/** Write events inside the caller's transaction (interactive `$transaction(async tx => …)` or a plain client). */
export async function notify(client: NotificationClient, events: NotificationEvent[]): Promise<void> {
  for (const e of events) await client.notification.upsert(upsertArgs(e))
}

/** The same writes as operations, for a batch `$transaction([...])`. */
export function notificationOps<C extends NotificationClient>(client: C, events: NotificationEvent[]) {
  return events.map(e => client.notification.upsert(upsertArgs(e)))
}

/** Bell badge: hidden at 0, then 1–9, then 9+. */
export function badgeText(n: number): string | null {
  if (!(n > 0)) return null
  return n > 9 ? '9+' : String(n)
}

/** "Today, 2:15 pm" · "Yesterday, 9:03 am" · "3 Nov" · "3 Nov 2025". */
export function timeLabel(at: Date, now: Date = new Date()): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(now) - day(at)) / 86_400_000)
  if (diff === 0) return `Today, ${formatTime(at)}`
  if (diff === 1) return `Yesterday, ${formatTime(at)}`
  return at.getFullYear() === now.getFullYear() ? shortDay(at) : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
