// How many things wait on staff, per admin page, for the sidebar counts. Each count is only worked out for a page the
// staff member may view, so the numbers never leak what a role can't see. Light count() queries only.
import type { PrismaClient } from '@prisma/client'
import { hasPermission, type Perm, type ScreenKey } from '@/lib/permissions'
import { IN_FLIGHT_WITHDRAWAL_STATUSES } from '@/lib/redemption-statuses'
import { TRANSFER_METHOD } from '@/lib/transfer-intent'
import { INTENT_REVIEW } from '@/lib/payment-intent'

/** The office's turn on a redemption: the agent approved it, or a payout is under way or being checked.
 *  Pending / TokenValidated wait on the customer or agent, so they are not counted. */
export const OFFICE_REDEMPTION_STATUSES = ['AgentApproved', 'AwaitingOTP', 'Finalizing', 'Processing']

export const NAV_COUNT_SCREENS = {
  withdrawals: 'withdrawals',
  bankTransfers: 'bank-transfers',
  redemptions: 'redemptions',
  bonusWithdrawals: 'redemptions',
  agents: 'agents',
  reports: 'reports',
  agentRequests: 'agent-requests',
  customerRequests: 'customer-requests',
  loans: 'loans',
} as const satisfies Record<string, ScreenKey>

export type NavCountKey = keyof typeof NAV_COUNT_SCREENS
export type NavCounts = Partial<Record<NavCountKey, number>>

export function visibleCountKeys(perms: readonly Perm[]): NavCountKey[] {
  return (Object.keys(NAV_COUNT_SCREENS) as NavCountKey[]).filter(k => hasPermission(perms, NAV_COUNT_SCREENS[k], 'view'))
}

type Client = Pick<PrismaClient, 'agentWithdrawal' | 'paymentIntent' | 'bankAlert' | 'earlyRedemption' | 'agentDocument' | 'agentPhotoRequest' | 'issueReport' | 'agentUpgradeRequest' | 'customerRequest' | 'customerPhotoRequest' | 'loan' | 'bonusWithdrawal'>

const COUNTERS: Record<NavCountKey, (c: Client) => Promise<number>> = {
  withdrawals: c => c.agentWithdrawal.count({ where: { status: { in: IN_FLIGHT_WITHDRAWAL_STATUSES } } }),
  bankTransfers: async c => (await c.paymentIntent.count({ where: { method: TRANSFER_METHOD, status: INTENT_REVIEW } })) + (await c.bankAlert.count({ where: { status: 'Unmatched' } })),
  redemptions: c => c.earlyRedemption.count({ where: { status: { in: OFFICE_REDEMPTION_STATUSES } } }),
  bonusWithdrawals: c => c.bonusWithdrawal.count({ where: { status: 'Pending' } }),
  agents: async c => {
    const withDocs = await c.agentDocument.findMany({ where: { docApprovalStatus: 'pending' }, select: { agentId: true }, distinct: ['agentId'] })
    const photos = await c.agentPhotoRequest.findMany({ where: { status: 'Pending' }, select: { agentId: true } })
    return new Set([...withDocs.map(d => d.agentId), ...photos.map(p => p.agentId)]).size
  },
  reports: c => c.issueReport.count({ where: { status: 'Open' } }),
  agentRequests: c => c.agentUpgradeRequest.count({ where: { status: 'Pending' } }),
  customerRequests: async c => (await c.customerRequest.count({ where: { status: 'Pending' } })) + (await c.customerPhotoRequest.count({ where: { status: 'Pending' } })),
  loans: c => c.loan.count({ where: { status: 'Pending' } }),
}

export async function navCounts(client: Client, keys: readonly NavCountKey[]): Promise<NavCounts> {
  const values = await Promise.all(keys.map(k => COUNTERS[k](client)))
  return Object.fromEntries(keys.map((k, i) => [k, values[i]]))
}
