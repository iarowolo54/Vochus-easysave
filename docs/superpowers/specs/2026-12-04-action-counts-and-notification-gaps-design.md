# Action counts in the nav + notification gaps — design

Date: 2026-12-04

## Why

The client wants staff to see at a glance which admin pages have something waiting for them (e.g. Agent withdrawals,
Bank transfers), the way Loan requests and Sign-ups already show a count. Agents get the same for their Redemptions tab.
Separately, several moments that change things for an agent or customer write no in-app notification today.

## Goals

1. Super-admin sidebar count on every page that holds work waiting on staff.
2. Agent bottom-nav count on Redemptions for requests waiting on the agent.
3. Fill the agent/customer in-app notification gaps listed below.

Non-goals: push notifications (parked), email/SMS changes (SMS costs money: no new sendSMS), staff in-app notifications.
Anti-goal: a count that includes things staff can't act on (it trains people to ignore it).

## Approaches (picked: A)

- **A. New `GET /api/admin/nav-counts` (picked).** Light `count()` queries only, each only for screens the actor may
  view, polled every 60 s while the tab is visible and on page change. Moves the existing three stats-fed badges onto it.
- B. Extend `/api/admin/stats`. Rejected: it sums every plan balance and deposit on every page change, refreshes only on
  navigation, and ignores per-screen permission.

## Sidebar counts (staff)

| Nav item (screen) | Counts |
|---|---|
| Agent withdrawals (`withdrawals`) | `AgentWithdrawal.status in IN_FLIGHT_WITHDRAWAL_STATUSES` |
| Bank transfers (`bank-transfers`) | `PaymentIntent` method transfer, status Review + `BankAlert.status = 'Unmatched'` |
| Redemptions (`redemptions`) | `EarlyRedemption.status in [AgentApproved, AwaitingOTP, Finalizing, Processing]` — office's turn only |
| Agents (`agents`) | agents with a document awaiting review + `AgentPhotoRequest.status = 'Pending'` |
| Problems reported (`reports`) | `IssueReport.status = 'Open'` |
| Customer upgrades / Sign-ups & photos / Loan requests | same rules as today, moved to nav-counts |
| Support chat | unchanged (its own 30 s poll) |

The response holds only keys the actor can view. `/api/admin/stats` keeps its fields (Home uses them).

## Agent Redemptions count

`EarlyRedemption` for the agent with `status = 'TokenValidated'` (the same rule as `/api/agent/redemption/pending`).
Added to the existing agent layout poll and passed as `badges.redeem` to `BottomNav`.

## New notifications (catalogue + sweep + `// notify:` mark, per backend-api.md)

| Kind | To | When | Where |
|---|---|---|---|
| `withdrawal_requested` | agent | request created | `api/agent/withdrawal` (replaces the `none` mark) |
| `transfer_in_review` | customer or agent | intent flipped to Review | `sendToReview` (customer-settle) + agent equivalent |
| `transfer_not_received` | customer or agent | transfer request closed with no money | nightly cron (time-based, no write to hook) |
| `auto_debit_failed` | customer | auto-debit attempt failed | `recordAutoDebitFailure` |
| `documents_approved` / `documents_rejected` | agent | staff decide documents | superadmin documents approve route |
| `registration_fee_paid` | customer | the fee owed from savings reaches zero | `takeRegistrationFee` |

Wording follows the plain-words rule; reasons stay on the record, never codes. Held money that matches no one
(`BankAlert` Unmatched) has no recipient, so it gets no notification; crediting it by hand already sends `savingsReceived`.

Dropped during the build: `withdrawal_retrying`. A Paystack failure on a withdrawal already sends `withdrawalDeclined`
("The bank transfer didn't go through", money back in commission); the only hand-back (Paystack has no record of the
transfer) changes nothing for the agent. Added during the build: the agent's wide-screen side menu shows the Redemptions
count too, and the admin phone menu button shows a dot when any page has a count.

## Left to the builder

Exact wording, dedupe keys (one per record; per-decision time when it can repeat), and the sweep queries for each kind.
