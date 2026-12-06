# Customer referral bonus — design

> **Changed 2026-12-06 (owner):** the bonus can no longer be moved into savings — it was too confusing. Online customers
> withdraw it to a bank (same flow as before: no extra password or code); cash customers take it as cash from their agent.
> Sign-up links an agent emails carry a referral and work for 48 hours, once. Mentions of "move to savings" below are superseded.


Date: 2026-12-05 · Status: approved by owner 2026-12-05

## What it does

Every customer (online and cash) has a referral code. A customer who brings a friend to **their own agent** gets a
bonus once that friend makes their first saving. The bonus lands in the referrer's new **Referral bonus** balance,
which they can move into savings or withdraw straight away.

## Decisions (from the owner, 2026-12-05)

| # | Decision |
|---|---|
| 1 | The agent registers the referred person and **chooses** Cash saver or Online saver; nothing is decided automatically. |
| 2 | A code from another agent's customer is **blocked** at registration. |
| 3 | The bonus is paid when the new customer makes their **first saving**. |
| 4 | Credited to the referrer's wallet ("Referral bonus" balance); withdrawable straight away. |
| 5 | The amount follows the **referrer's** type: one amount for online referrers, one for cash referrers. |
| 6 | Only the referrer is paid; the new customer gets nothing. |
| 7 | On/off switch in super admin, ships **off**. |
| 8 | The agent sees every customer's code on their customer screen; online customers also see their own on their dashboard. |
| 9 | The agent gets only the normal registration reward. |
| B | "Online saver" by agent = agent enters name, phone, email + code; the person gets an email link and finishes sign-up themselves. |
| C | Bonus bank withdrawals are paid by staff by hand (mark Paid / Reject), not through automatic payouts. |
| D | A cash bonus payout needs the customer's code, sent by SMS (owner approved the SMS cost, 2026-12-05). |
| E | Moving the bonus into savings takes no fee. (The balance only ever receives referral bonuses.) |
| F | The Online saver choice appears only when a referral code is entered. With no code, agent registration is unchanged (cash). |

Assumed (say if wrong): agent-invited online customers go live when they finish sign-up, no office approval (same as
today's online sign-ups).

## The referral code

- `Customer.referralCode`: 6 characters from an unambiguous alphabet (no 0/O/1/I), generated with `node:crypto`,
  unique. Not the customer ID (CST-…), which is sequential and guessable.
- Given lazily: `ensureReferralCode` assigns one the first time a code is shown (agent screen, customer dashboard).
  A code that was never shown can't have been shared, so no backfill is needed.

## Flow 1 — agent registers a cash saver with a code

1. Enrol step 1 gets an optional **Referral code** field. Once a valid code is entered, a **Cash saver / Online saver**
   choice appears (default Cash). With no code the form is exactly as today.
2. On submit the server looks up the code: unknown → "No customer has this code"; belongs to another agent's
   customer → "This code belongs to a customer of another agent" (blocked); referrer not Active → blocked.
3. The `CustomerRequest` stores `referrerId`. At office approval the check runs again (the referrer may have moved
   agent meanwhile) and `Customer.referredBy` is set.

## Flow 2 — agent registers an online saver with a code

1. Agent picks **Online saver**: the form becomes name, phone, email, referral code (no photo/plan — the person adds
   those themselves).
2. Same code check. A `CustomerInvite` is created with the email, phone, name and `referrerId`; the person is emailed
   the sign-up link (new email, designed via email-designer).
3. `/customer/enroll` with that invite pre-fills name/phone/email; on completion `Customer.referredBy` is set from
   the invite (code re-checked against the invite's agent).
4. The agent's existing "copy invite link" stays as it is (no referral).

## Paying the bonus

- Trigger: the referred customer's **first credited saving** — agent saving (single and bulk), online transfer
  settle, auto-debit. One shared helper `creditReferralBonus(client, customerId)` is called right after the saving is
  recorded (where the agent registration reward is called today), in its own transaction. It is idempotent, and the
  nightly cron runs it for any referred customer who has saved but wasn't paid, so a missed call can't lose a bonus.
- It pays only if: the switch is on, the customer has `referredBy`, no bonus row exists for them, and any registration
  fee owed from savings is cleared (same rule as the agent reward).
- `ReferralBonus` row (unique on `referredId`, so it can never pay twice): referrer, referred, amount, referrer type.
  Amount comes from settings at the time of payment.
- Referrer's balance goes up; a wallet ledger row is written; referrer is notified ("Your referral bonus of ₦X is in").

## The Referral bonus balance

Reuses the unused `Customer.walletBalance`. Every movement writes a `CustomerWalletEntry` ledger row
(type, amount, balanceAfter, ref, plus plan/agent/bank fields as needed). All debits are conditional updates
(`walletBalance >= amount`).

| Customer | Move to savings | Withdraw |
|---|---|---|
| Online | Customer picks an active plan; amount added to it, no fee | Customer enters bank + account (same form as Redeem, last account offered). Creates a request in a new admin **Bonus withdrawals** list; staff pay by bank transfer and mark Paid, or reject (money returns to the balance). |
| Cash | Agent does it for them from the customer screen | Agent taps **Pay out bonus**; a 6-digit code goes to the customer by `collectionCodeChannels` (SMS, plus confirmed email). Agent enters the code (hashed, 10 minutes, 5 tries — the roll-over code's store), hands over cash; the customer's balance goes down and the agent's wallet goes up by the same amount (as with cash redemptions). |

## Screens

- **Customer dashboard (online):** Referral card — code with Copy, "You've earned ₦X", balance with Move to savings
  / Withdraw. Hidden while the switch is off.
- **Agent customer screen:** code for every customer; for customers with a balance, Pay out bonus (cash) and Move
  to savings. Shows who referred them and how many they've referred.
- **Agent enrol:** Cash/Online choice + referral code field.
- **Super admin → Rewards:** new Referral bonus section — on/off, online amount, cash amount (`PlatformSetting`).
- **Super admin:** Bonus withdrawals list (Pending → Paid / Rejected), counted in the sidebar badge; referrals shown on
  the customer detail.

## Notifications

New catalogue kinds (+ sweep): referral bonus earned, bonus moved to savings, bonus withdrawal paid / rejected,
cash bonus paid out by agent. Every new write gets its `// notify:` marker. The only SMS is the cash payout code (`// sms:` marked, owner-approved); the invite is email.

## Audit

Settings changes, bonus credit, every withdrawal / payout / move, and admin Paid/Rejected are logged with `logAudit`
in the same transaction.

## Risks and how they're handled

- **Fake sign-ups to farm bonuses** — bonus waits for a real first saving; one bonus per referred customer; same
  agent only; office approval still applies to cash savers. A determined agent could still fund a fake first
  saving — keep the bonus well below the registration fee so it never pays to cheat.
- **Agent pockets a cash customer's bonus** — the payout needs the code sent to the customer's phone.
- **Bank details aren't verified** — same as Redeem today; staff check the name in their bank app before paying.

## Out of scope

Bonus for the new customer, agent extra commission, online self-entry of a code without an agent, phone push,
any other SMS for referrals, using the balance for anything but referral bonuses.

## Build notes

- Migration adds: `Customer.referralCode`, `CustomerRequest.referrerId`, `CustomerInvite` email/phone/name/referrerId,
  `ReferralBonus`, `CustomerWalletEntry`, `BonusWithdrawal`. The payout code reuses `PasswordResetOtp` (purpose
  `bonus_payout:<customerId>`), as the roll-over code does. Deploy needs the migration step.
- Unit tests: code generation/format, referrer check (unknown / other agent / inactive / ok), bonus eligibility,
  balance debit guards. Tripwire tests stay green.
