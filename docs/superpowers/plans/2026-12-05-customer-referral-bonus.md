# Customer Referral Bonus Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers refer people to their own agent with a code; the referrer gets a configurable bonus (online vs cash amount) in a Referral bonus balance after the new customer's first saving, and can move it into savings or withdraw it.

**Architecture:** Pure rule functions in `src/lib/referral*.ts` (unit-tested) with thin Prisma wrappers; the bonus is paid by one idempotent helper called after each first-saving path plus a nightly catch-up. The balance reuses `Customer.walletBalance`, every movement writes a `CustomerWalletEntry` ledger row, and online bank withdrawals are a `BonusWithdrawal` queue paid by staff by hand. Cash payouts are confirmed by a code sent by SMS, using the roll-over code's `PasswordResetOtp` store.

**Tech Stack:** Next.js 16 App Router route handlers, Prisma + SQLite, node:test via tsx, plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-05-customer-referral-bonus-design.md`

## Global Constraints

- Work on branch `feature/referral-bonus` cut from latest `main` (one chat, no subagents unless the user asks; emails go to the email-designer subagent).
- Ships **off**: `PlatformSetting` key `referralBonus`, default `{ on: false, onlineAmount: 0, cashAmount: 0 }`.
- Amount is chosen by the **referrer's** `Customer.type` (`'online'` → onlineAmount, `'offline'` → cashAmount), read at payment time.
- Same agent only: `referrer.agentId === registeringAgent.id`, otherwise blocked with `This code belongs to a customer of another agent.`
- Bonus only after the referred customer has ≥1 `Transaction` with `type: 'saving'` and `registrationFeeOwed === 0`; one bonus per referred customer (unique `ReferralBonus.referredId`).
- Moving to savings takes **no fee, no commission**, and is recorded as `Transaction.type = 'referral_bonus'` (never `'saving'`).
- Referral code: 6 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, `node:crypto` `randomInt`, unique; never derived from the CST number.
- Online saver by agent appears **only** when a valid code is entered; without a code, enrolment is unchanged.
- The only new SMS is the cash bonus payout code, marked `// sms: cash bonus payout code — owner approved 2026-12-05`.
- Every money write: conditional `updateMany` (`walletBalance: { gte: amount }`), check `count === 1`, `logAudit` + `notify` in the same transaction.
- Customer-facing word is **Redeem**/**withdraw** (not "collect"); admin actor recorded as the staff member; plain words in agent UI.
- Screens must work at 360px; amount inputs `inputMode="decimal"`; money shown with `formatNaira`.
- Tests: `npx tsx --test tests/<file>.test.ts` (unit only; `*.int.test.ts` write the local dev.db — don't add new ones).

## Review Focus

1. **Referrer changes agent or is closed between code entry and approval/enrol** — the re-check at approval/enrol must drop the referral (customer still created, `referredBy` null) rather than fail the registration. Test in Task 3 (`referrerError` for status/agent) and Task 4 (approval keeps going with `referredBy: null`).
2. **Self-referral / same person** — a code whose owner has the same phone as the new person is refused (`You can't use your own code.`). Test in Task 3.
3. **Two first savings at once (bulk + single, or webhook replay)** — the bonus is paid exactly once. Test in Task 6 (second call returns `already_paid`, unique key).
4. **Double tap on Withdraw / Pay out** — balance never goes negative; second request fails with the insufficient message. Test in Task 7 (`bonusDebitAllowed` with stale balance) and the conditional update.
5. **Switch turned off after someone saved but before the nightly catch-up** — no bonus is paid while off; turning it on later pays only customers whose first saving is after it was turned on (`firstSavingAt >= onSince`). Test in Task 6.

---

### Task 1: Schema, referral code and settings

**Files:**
- Modify: `prisma/schema.prisma` (Customer, CustomerRequest, CustomerInvite; new models)
- Create: `prisma/migrations/<ts>_customer_referral_bonus/` (via `npx prisma migrate dev --name customer_referral_bonus`)
- Create: `src/lib/referral-code.ts`, `src/lib/referral-settings.ts`
- Test: `tests/referral-code.test.ts`, `tests/referral-settings.test.ts`

**Interfaces:**
- Produces:
  - Schema: `Customer.referralCode String? @unique`; `CustomerRequest.referrerId String?`; `CustomerInvite.firstName/lastName/phone/email String?`, `referrerId String?`.
  - `model ReferralBonus { id String @id @default(cuid()); referrerId String; referredId String @unique; amount Float; referrerType String; createdAt DateTime @default(now()) }` (relations to Customer named `"BonusesEarned"` / `"BonusFor"`).
  - `model CustomerWalletEntry { id; customerId; type String /* referral_bonus | to_savings | bank_withdrawal | withdrawal_returned | cash_payout */; amount Float /* always positive */; balanceAfter Float; ref String @unique; planId String?; agentId String?; withdrawalId String?; createdAt }` + `@@index([customerId, createdAt])`.
  - `model BonusWithdrawal { id; ref String @unique; customerId; amount Float; bankCode; bankName; accountNumber; accountName; status String @default("Pending") /* Pending | Paid | Rejected */; adminNote String?; requestedAt DateTime @default(now()); decidedAt DateTime?; decidedBy String? }` + `@@index([status])`.
  - `REFERRAL_ALPHABET`, `newReferralCode(): string`, `normalizeReferralCode(input: unknown): string | null` (trim, uppercase, strip spaces/dashes; null unless 6 chars of the alphabet).
  - `ensureReferralCode(client: PrismaClient, customerId: string): Promise<string>` — returns existing, else sets a new one (retry up to 5 times on P2002).
  - `type ReferralSettings = { on: boolean; onlineAmount: number; cashAmount: number; onSince: string | null }`; `parseReferralSettings(body: unknown, prev: ReferralSettings, now: Date): { ok: true; value: ReferralSettings } | { ok: false; error: string }`; `getReferralSettings(client)`, `saveReferralSettings(client, s)`; `amountFor(s: ReferralSettings, referrerType: string): number`.

- [ ] **Step 1: Write failing tests** — `referral-code.test.ts`: 1000 codes all match `/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/`; `normalizeReferralCode(' ab3-d e9 ')` → `'AB3DE9'`; `normalizeReferralCode('AB0DE9')` → `null` (0 not in alphabet); `normalizeReferralCode(42)` → `null`. `referral-settings.test.ts`: amounts must be whole naira 0–100000 (`'Enter an amount from ₦0 to ₦100,000.'`); turning on with both amounts 0 → error `'Set at least one bonus amount before turning it on.'`; off→on sets `onSince` to `now.toISOString()`; on→on keeps the old `onSince`; on→off sets `onSince: null`; `amountFor(s,'online')` = onlineAmount, `amountFor(s,'offline')` = cashAmount.
- [ ] **Step 2: Run** `npx tsx --test tests/referral-code.test.ts tests/referral-settings.test.ts` — expect FAIL (modules missing).
- [ ] **Step 3: Edit schema, run** `npx prisma migrate dev --name customer_referral_bonus` (check the generated SQL only adds columns/tables), **implement** both libs (settings JSON in `PlatformSetting` key `referralBonus`, like `src/lib/agent-award.ts`).
- [ ] **Step 4: Run tests** — PASS. Run `bash scripts/check-datetimes.sh` if present — PASS.
- [ ] **Step 5: Commit** `feat(referral): schema, referral codes and bonus settings`

### Task 2: Super-admin settings in Rewards

**Files:**
- Create: `src/app/api/admin/referral-settings/route.ts`
- Modify: `src/app/superadmin/rewards/page.tsx` (new section after Promos)

**Interfaces:**
- Consumes: `getReferralSettings`, `parseReferralSettings`, `saveReferralSettings` (Task 1).
- Produces: `GET /api/admin/referral-settings` → `{ on, onlineAmount, cashAmount }` (`requirePermission('rewards','view')`); `PUT` same body → saved settings (`requirePermission('rewards','manage')`), `logAudit` action `referral_settings_changed` with before/after amounts.

- [ ] **Step 1: Implement route** — 400 with the parse error; audit actor from guard.
- [ ] **Step 2: Add "Referral bonus" card** — switch (On/Off), "Online customer refers" and "Cash customer refers" amount fields, Save; loading/error states via existing `LoadError`; copy: hint under the card "Paid to the customer who referred, after the new customer's first saving."
- [ ] **Step 3: Check** `npx tsc --noEmit 2>&1 | grep -E "referral|rewards"` — no new errors.
- [ ] **Step 4: Commit** `feat(referral): super-admin referral bonus settings`

### Task 3: Referrer check

**Files:**
- Create: `src/lib/referral.ts`
- Create: `src/app/api/agent/referral-check/route.ts`
- Test: `tests/referral.test.ts`

**Interfaces:**
- Consumes: `normalizeReferralCode` (Task 1).
- Produces:
  - `type ReferrerFacts = { id: string; agentId: string; status: string; phone: string; firstName: string; lastName: string; type: string }`
  - `referrerError(r: ReferrerFacts | null, ctx: { agentId: string; newPhone?: string }): string | null` — messages: null → `'No customer has this code. Check it and try again.'`; other agent → `'This code belongs to a customer of another agent.'`; `status !== 'Active'` → `'This customer’s account isn’t active, so their code can’t be used.'`; same normalized phone → `'You can’t use your own code.'`.
  - `findReferrer(client, rawCode: unknown, ctx): Promise<{ ok: true; referrer: ReferrerFacts } | { ok: false; error: string }>` (invalid format → the "No customer" message).
  - `GET /api/agent/referral-check?code=` (agent NextAuth session) → `{ ok: true, name: 'Ada O.' }` or `{ ok: false, error }` — only first name + last initial returned.

- [ ] **Step 1: Write failing tests** for each `referrerError` message above, and `null` for an Active same-agent referrer with a different phone (phones compared via `normalizePhone`).
- [ ] **Step 2: Run** `npx tsx --test tests/referral.test.ts` — FAIL.
- [ ] **Step 3: Implement** `referral.ts` and the route (401 without session; agent looked up by `session.user.agentId`).
- [ ] **Step 4: Run tests** — PASS.
- [ ] **Step 5: Commit** `feat(referral): referrer check for agents`

### Task 4: Cash saver with a code

**Files:**
- Modify: `src/lib/customer-request.ts` (`parseRequestBody` accepts `referralCode`; `approveCustomerRequest` sets `referredBy` + `referralCode`)
- Modify: `src/app/api/customers/requests/route.ts` (resolve code → `referrerId`)
- Modify: `src/app/dashboard/enrol/page.tsx` (Referral code field on step 1, checked live; shows "Referred by Ada O.")
- Test: `tests/referral.test.ts` (add)

**Interfaces:**
- Consumes: `findReferrer`, `referrerError` (Task 3), `newReferralCode` (Task 1).
- Produces: `CustomerRequest.referrerId` set on create; on approval `Customer.referredBy = referrerId` only if `referrerError(current referrer, { agentId: r.agentId, newPhone: r.phone }) === null`, else null with audit note `referral dropped: <reason>`; every newly approved customer gets `referralCode: newReferralCode()`.
- Pure helper: `referralOnApproval(referrer: ReferrerFacts | null, r: { agentId: string; phone: string }): { referredBy: string | null; dropped: string | null }`.

- [ ] **Step 1: Failing tests** — `referralOnApproval` returns `{ referredBy: id, dropped: null }` when valid; when the referrer moved agent, `{ referredBy: null, dropped: 'This code belongs to a customer of another agent.' }`; when `referrer` is null and no code was given, `{ referredBy: null, dropped: null }`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** — `parseRequestBody` keeps `referralCode` out of the Prisma spread (resolve to `referrerId` in the route; 400 with the `findReferrer` error). Approval keeps its existing `// notify:` markers.
- [ ] **Step 4: Enrol UI** — optional field "Referral code" with a Check on blur; on error show it under the field and disable Next; empty is fine.
- [ ] **Step 5: Run tests** — PASS; `npx tsx --test tests/notification-coverage.test.ts` — PASS.
- [ ] **Step 6: Commit** `feat(referral): agents add a referral code to cash saver registrations`

### Task 5: Online saver invited by the agent

**Files:**
- Create: `src/app/api/agent/referral-invite/route.ts`
- Create: `src/lib/referral-invite-email.ts` (built by the **email-designer** subagent with `renderEmail`)
- Modify: `src/app/api/customer/enroll/route.ts` (prefill + set `referredBy` + `referralCode`)
- Modify: `src/app/customer/enroll/page.tsx` (prefill from invite)
- Modify: `src/app/dashboard/enrol/page.tsx` (Cash saver / Online saver choice, shown only after a valid code)

**Interfaces:**
- Consumes: `findReferrer` (Task 3), `newReferralCode` (Task 1).
- Produces:
  - `POST /api/agent/referral-invite { firstName, lastName, phone, email, referralCode }` → `{ ok: true, sentTo }`. Validates with existing `normalizeEmail`, `normalizePhone`, `findIdentityConflict`; code required (400 `'Enter the customer’s referral code.'`); creates `CustomerInvite { token: randomBytes(16).hex, agentId, firstName, lastName, phone, email, referrerId }`; emails the `/customer/enroll?ref=<token>&aid=<agentCode>` link; `logAudit` `referral_invite_sent`.
  - `GET /api/customer/enroll?ref=` (or existing invite lookup) returns `{ firstName, lastName, phone, email }` for an unused invite.
  - Enrol completion: if `invite.referrerId`, re-check with `referralOnApproval` (Task 4) using `invite.agentId`; set `referredBy`; always set `referralCode: newReferralCode()`.

- [ ] **Step 1: Hand the email to email-designer** — brief: "Invitation from <agent first name> to open a Vochus Easy Save online account, referred by <referrer first name>; one button to finish sign-up; link valid until used." Get back `referralInviteEmail({ name, agentName, referrerName, link })`.
- [ ] **Step 2: Implement the route and enroll changes.**
- [ ] **Step 3: Enrol UI** — after a valid code: two big choices "Cash saver (I collect their cash)" / "Online saver (they save from their phone)". Online shows only name, phone, email and a "Send sign-up link" button; success screen "Link sent to a***@gmail.com".
- [ ] **Step 4: Check** `npx tsc --noEmit 2>&1 | grep -E "enrol|enroll|referral"` — no new errors; existing enroll unit tests pass.
- [ ] **Step 5: Commit** `feat(referral): agents invite online savers with a referral code`

### Task 6: Paying the bonus

**Files:**
- Create: `src/lib/referral-bonus.ts`
- Modify: `src/lib/notifications.ts` (kind `referral_bonus_earned`, `notifications.referralBonusEarned`)
- Modify: `src/lib/notification-sweep.ts` (rows `referralBonuses`)
- Modify: call sites after `creditRegistrationReward(...)` in `src/app/api/transactions/saving/route.ts`, `src/app/api/transactions/saving/bulk/route.ts` (both branches), `src/lib/customer-settle.ts`; after the credit in `src/lib/auto-debit-credit.ts` and `src/app/api/customer/auto-debit/verify/route.ts`
- Modify: `src/app/api/cron/daily/route.ts` (catch-up)
- Modify: `tests/notification-coverage.test.ts` (add `{ what: 'referral bonus', re: /\breferralBonus\.(create|upsert)\(/ }`)
- Test: `tests/referral-bonus.test.ts`

**Interfaces:**
- Consumes: `getReferralSettings`, `amountFor` (Task 1).
- Produces:
  - `bonusDecision(f: { settings: ReferralSettings; referredBy: string | null; alreadyPaid: boolean; feeOwed: number; firstSavingAt: Date | null; referrerType: string }): { pay: true; amount: number } | { pay: false; reason: 'off' | 'not_referred' | 'already_paid' | 'fee_owed' | 'no_saving' | 'before_on' | 'zero_amount' }`
  - `creditReferralBonus(client: PrismaClient, referredId: string, now?: Date): Promise<{ paid: boolean; reason?: string }>` — one `$transaction`: `referralBonus.create` (P2002 → `already_paid`), `customer.update` referrer `walletBalance: { increment }`, `customerWalletEntry.create` type `referral_bonus` (ref `RB-` + 8 random), `logAudit` `referral_bonus_paid`, `notify(tx, notifications.referralBonusEarned({ referrerId, referredFirstName, amount, bonusId }))`.
  - `payMissedReferralBonuses(client, now): Promise<number>` — referred customers with a saving and no bonus row, last 60 days, max 200.
  - Notification: title `Your referral bonus of ₦X is in`, body `<First name> made their first saving.`, href `/customer/referral`, dedupeKey `referral-bonus:<bonusId>`.

- [ ] **Step 1: Failing tests** for `bonusDecision`: each reason above; `before_on` when `firstSavingAt < settings.onSince`; online referrer gets onlineAmount, offline gets cashAmount; amount 0 → `zero_amount`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; call sites use `creditReferralBonus(prisma, customer.id).catch(() => {})` after the saving, with marker `// notify: referralBonusEarned` above the `referralBonus.create`.
- [ ] **Step 4: Sweep + cron** — sweep rebuilds `referralBonusEarned` from `ReferralBonus` rows in the window; cron calls `payMissedReferralBonuses` and audits `referral_bonuses_caught_up` when > 0.
- [ ] **Step 5: Run** `npx tsx --test tests/referral-bonus.test.ts tests/notification-coverage.test.ts tests/notification-sweep*.test.ts` — PASS.
- [ ] **Step 6: Commit** `feat(referral): pay the referral bonus after the first saving`

### Task 7: Bonus balance — move to savings, withdraw, cash payout

**Files:**
- Create: `src/lib/bonus-wallet.ts`, `src/lib/bonus-payout-code.ts`
- Modify: `src/lib/password-reset.ts` (`ResetPurpose` adds `` `bonus_payout:${string}` ``)
- Modify: `src/lib/notifications.ts` + sweep (kinds `bonus_moved`, `bonus_withdrawal_paid`, `bonus_withdrawal_rejected`, `bonus_paid_out`)
- Modify: `tests/notification-coverage.test.ts` (add `{ what: 'bonus withdrawal', re: /\bbonusWithdrawal\.(create|update|updateMany)\(/ }`)
- Test: `tests/bonus-wallet.test.ts`

**Interfaces:**
- Consumes: `creditOpenPlan` (`src/lib/redemption-balance.ts`), `issueResetCode`/`redeemResetCode`/`cancelResetCode` (`src/lib/password-reset.ts`), `collectionCodeChannels` (`src/lib/customer-channels.ts`), `sendSMS`, `bankByCode`, `cleanAccountName`.
- Produces:
  - `bonusDebitAllowed(balance: number, amount: number): string | null` — `'Enter an amount.'` (≤0 / NaN), `'You have ₦X in your referral bonus.'` (> balance, compared with `money()`).
  - `moveBonusToSavings(client, { customerId, planId, amount, by: { type: 'customer' | 'agent'; id: string; name: string } })` — plan must belong to the customer and be open (`creditOpenPlan`); conditional debit; `Transaction { type: 'referral_bonus', amount, ref: 'RBM-'+random, customerId, savingsPlanId }`; ledger `to_savings`; audit; notify `bonusMoved`.
  - `requestBonusWithdrawal(client, { customerId, amount, bankCode, accountNumber, accountName })` — online customers only; conditional debit; `bonusWithdrawal.create` (`// notify: none — the office acts next; the customer sees it Pending`); ledger `bank_withdrawal`; audit.
  - `decideBonusWithdrawal(client, { id, decision: 'Paid' | 'Rejected', note?: string, admin: { id, name } })` — `updateMany where { id, status: 'Pending' }` count 1; Rejected credits back + ledger `withdrawal_returned`; notify paid/rejected.
  - `requestBonusPayoutCode(customer, agentName)` → `{ ok: true; resetId; sentTo } | { ok: false; reason: 'wait' | 'not_sent' }` — purpose `bonus_payout:<customerId>`; SMS text `Vochus Easy Save: your code to collect your referral bonus of ₦X is 123456. Valid 10 minutes. Give it to your agent only when you receive the cash.`; confirmed email as well per `collectionCodeChannels({ online: false, ... })`.
  - `payOutCashBonus(client, { customerId, agentId, amount, resetId, code })` — cash customers of that agent only; code must redeem; conditional debit customer; `agent.walletBalance` increment; ledger `cash_payout` with `agentId`; audit; notify `bonusPaidOut` (customer + agent).

- [ ] **Step 1: Failing tests** — `bonusDebitAllowed(500, 0)` → `'Enter an amount.'`; `(500, 500.004)` → null (money rounding); `(500, 501)` → `'You have ₦500 in your referral bonus.'`; `(0, 100)` (double tap, stale balance) → message. SMS-site test still passes with the marker.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** both libs.
- [ ] **Step 4: Run** `npx tsx --test tests/bonus-wallet.test.ts tests/sms-sites.test.ts tests/notification-coverage.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(referral): referral bonus balance — move to savings, withdraw, cash payout`

### Task 8: Customer screens (online)

**Files:**
- Create: `src/app/api/customer/referral/route.ts` (GET), `src/app/api/customer/referral/move/route.ts` (POST), `src/app/api/customer/referral/withdraw/route.ts` (POST)
- Create: `src/app/customer/referral/page.tsx`
- Modify: `src/app/customer/dashboard/page.tsx` (Referral card), `src/app/globals.css` (only new `.ref-*` classes)

**Interfaces:**
- Consumes: Task 1 `ensureReferralCode`, `getReferralSettings`; Task 7 functions.
- Produces: `GET` → `{ on, code, balance, earnedCount, entries: [{ type, amount, at }], plans: [{ id, goal }], lastBank }` (session customer only; `lastBank` as in redeem route). POST bodies: `{ planId, amount }`, `{ amount, bankCode, accountNumber, accountName }`.

- [ ] **Step 1: Routes** — `getCustomerSession()`; 401; online-only for withdraw (403 for cash customers: `'Ask your agent to pay out your bonus.'`).
- [ ] **Step 2: UI** — dashboard card (hidden when `on` false and balance 0): code + Copy, "₦X referral bonus", buttons Move to savings / Withdraw. Page: history list, empty state "No referral bonus yet. Share your code — when someone your agent signs up makes their first saving, you get ₦X."; withdraw reuses the Redeem bank form fields.
- [ ] **Step 3: Check at 360px** (recipe in memory `ui-check-recipe`) incl. both dialogs.
- [ ] **Step 4: Commit** `feat(referral): customer referral card, move to savings and withdraw`

### Task 9: Agent screens

**Files:**
- Create: `src/app/api/customers/[id]/referral/route.ts` (GET), `.../referral/move/route.ts`, `.../referral/payout-code/route.ts`, `.../referral/payout/route.ts`
- Modify: `src/app/dashboard/customers/page.tsx` (`CustomerDetail`: Referral section)

**Interfaces:**
- Consumes: Task 1 `ensureReferralCode`; Task 7 functions.
- Produces: each route checks the customer with `{ id, agentId: agent.id }` (404 otherwise). GET → `{ code, balance, referredBy: 'Ada O.' | null, referralsCount }`. Payout/move only for `type: 'offline'` customers (403 otherwise).

- [ ] **Step 1: Routes.**
- [ ] **Step 2: UI** — in `CustomerDetail`: "Referral code AB3DE9" (copy button), "Referred by …", "Referred N people"; when balance > 0 and cash customer: "Referral bonus ₦X" + Pay out (amount → Send code → enter 6-digit code → Paid) and Move to savings (plan picker).
- [ ] **Step 3: Check at 360px**, incl. the code step with the keyboard open.
- [ ] **Step 4: Commit** `feat(referral): agents see referral codes and pay out cash bonuses`

### Task 10: Admin bonus withdrawals and customer detail

**Files:**
- Create: `src/app/api/admin/bonus-withdrawals/route.ts` (GET list), `src/app/api/admin/bonus-withdrawals/[id]/route.ts` (POST decide)
- Create: `src/app/superadmin/bonus-withdrawals/page.tsx`
- Modify: `src/lib/nav-counts.ts` + admin sidebar (count of Pending), admin customer detail (referrer, referrals, balance)

**Interfaces:**
- Consumes: `decideBonusWithdrawal` (Task 7).
- Produces: list guarded by `requirePermission('redemptions','view')`, decide by `requirePermission('redemptions','manage')`; body `{ decision: 'Paid' | 'Rejected', note? }` (note required for Rejected: `'Say why it was rejected.'`).

- [ ] **Step 1: Routes + page** — table: customer, amount, bank/account/name, requested, actions Mark paid / Reject; empty and error states; copy reminds staff "Check the account name in your bank app before paying."
- [ ] **Step 2: Nav count + customer detail.**
- [ ] **Step 3: Commit** `feat(referral): admin bonus withdrawals list`

### Task 11: Finish

- [ ] **Step 1:** `npx tsc --noEmit` — no new errors vs `main` (compare counts).
- [ ] **Step 2:** All new unit tests + `tests/notification-coverage.test.ts` + `tests/sms-sites.test.ts` — PASS.
- [ ] **Step 3:** Run `/review-changes` (code-reviewer + security-auditor for money paths + ux-reviewer); fix real findings.
- [ ] **Step 4:** Browser check at 360px: agent enrol with code (cash + online), customer card, agent payout with code, admin withdrawal.
- [ ] **Step 5:** Merge to `main`; deploy note: migration `customer_referral_bonus` (deploy.sh runs `migrate deploy`); feature ships off until amounts are set.
