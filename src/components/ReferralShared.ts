// Types and wording shared by the customer's referral page and the agent's customer screen.
export type ReferralEntry = { ref: string; type: string; amount: number; createdAt: string }
export type ReferralData = {
  on: boolean; amount: number; minSaving: number; type: 'online' | 'cash'; code: string; balance: number; earned: number; earnedCount: number
  referredCount: number; referredBy: string | null; referralDropped?: string | null; entries: ReferralEntry[]
  waiting: { ref: string; amount: number; requestedAt: string; bank: string }[]
  lastBank: { bankCode: string; bankName: string; accountNumber: string; accountName: string } | null
}

export const ENTRY_LABEL: Record<string, { label: string; sign: '+' | '−' }> = {
  referral_bonus: { label: 'Referral bonus', sign: '+' },
  spin_prize: { label: 'Spin & Win prize', sign: '+' },
  bank_withdrawal: { label: 'Sent to bank', sign: '−' },
  withdrawal_returned: { label: 'Withdrawal returned', sign: '+' },
  cash_payout: { label: 'Paid in cash', sign: '−' },
}

/** "500" / "500.5" → number, or NaN. Commas allowed. */
export const parseAmount = (s: string) => Number(s.replace(/,/g, '').trim() || 'NaN')

/** An online customer's own sign-up link (path only; the page adds its own address). */
export const referralLinkPath = (code: string) => `/customer/enroll?r=${encodeURIComponent(code)}`
