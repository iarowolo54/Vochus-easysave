// How each notice looks in the list: its tone and icon. Typed on NotificationKind, so a new kind without an icon
// fails the type check instead of quietly showing the plain fallback.
import type { IconName } from '@/components/ui/icons'
import type { NotificationKind } from '@/lib/notifications'

export type Tone = 'in' | 'out' | 'attention' | 'security'

export const NOTIFICATION_TONE: Record<NotificationKind, [Tone, IconName]> = {
  saving_received: ['in', 'deposit'], online_saving_by_transfer: ['in', 'deposit'], wallet_funded: ['in', 'wallet'],
  collection_paid: ['in', 'cash'], collection_paid_agent: ['in', 'cash'], withdrawal_paid: ['in', 'cash'],
  collection_requested: ['out', 'redeem'], collection_wanted: ['out', 'redeem'], collection_approved: ['out', 'check'],
  collection_declined: ['attention', 'error'], collection_declined_agent: ['attention', 'error'], withdrawal_declined: ['attention', 'error'],
  plan_ending_soon: ['attention', 'calendar'], plan_ended: ['attention', 'calendar'], plans_ending_this_week: ['attention', 'calendar'],
  plan_uncollected: ['attention', 'cash'], uncollected_this_week: ['attention', 'cash'],
  ajo_joined: ['in', 'customers'], ajo_started: ['in', 'calendar'], ajo_paid: ['in', 'deposit'], ajo_paid_agent: ['in', 'deposit'],
  ajo_round_out: ['in', 'cash'], ajo_due: ['attention', 'calendar'], ajo_late: ['attention', 'calendar'], ajo_replaced: ['attention', 'customers'],
  new_phone: ['security', 'device'],
  customer_request_approved: ['in', 'check'], customer_request_denied: ['attention', 'error'], customer_request_needs_funds: ['attention', 'wallet'],
  customer_photo_approved: ['in', 'camera'], customer_photo_rejected: ['attention', 'camera'], customer_photo_requested: ['attention', 'camera'],
  own_photo_approved: ['in', 'camera'], own_photo_rejected: ['attention', 'camera'], own_photo_requested: ['attention', 'camera'],
  agent_upgrade_approved: ['in', 'check'], became_agent: ['in', 'team'], agent_upgrade_denied: ['attention', 'error'],
  fee_refunded: ['in', 'deposit'], commission_returned: ['out', 'commission'],
  support_reply: ['in', 'chat'],
  monthly_award_paid: ['in', 'gift'], agent_of_the_month: ['in', 'gift'],
  withdrawal_requested: ['out', 'withdraw'], transfer_in_review: ['attention', 'pending'], transfer_not_received: ['attention', 'error'],
  auto_debit_failed: ['attention', 'card'], document_approved: ['in', 'check'], document_rejected: ['attention', 'error'],
  registration_fee_paid: ['in', 'check'], registration_fee_paid_agent: ['in', 'check'],
  referral_bonus_earned: ['in', 'gift'], bonus_withdrawal_paid: ['in', 'cash'],
  bonus_withdrawal_rejected: ['attention', 'error'], bonus_paid_out: ['out', 'cash'], bonus_paid_out_agent: ['in', 'wallet'],
  spin_prize_won: ['in', 'gift'],
}

export function toneOf(kind: string): [Tone, IconName] {
  return (NOTIFICATION_TONE as Record<string, [Tone, IconName]>)[kind] ?? ['out', 'pending']
}
