# Action counts + notification gaps Implementation Plan

> **For agentic workers:** executed inline (project rule: one chat, no subagents). Steps use checkbox syntax.

**Goal:** Sidebar/bottom-nav counts for work waiting on staff and agents, plus the missing agent/customer in-app notifications.

**Architecture:** One pure counting module (`src/lib/nav-counts.ts`) behind a permission-filtered `GET /api/admin/nav-counts`,
polled by `AdminShell`. Agent Redemptions count added to `/api/agent/request-counts`. New notification kinds go through the
catalogue (`src/lib/notifications.ts`), the nightly sweep, and the `// notify:` tripwire marks.

**Tech Stack:** Next 16 App Router, Prisma/SQLite, node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-04-action-counts-and-notification-gaps-design.md`

## Global Constraints

- No new `sendSMS`/email. No `as any`. Notification text from typed facts only (no codes, reasons stay on records).
- Counts only for screens the actor can view (`hasPermission(perms, screen, 'view')`).
- Plain words; customer payout wording is "Redeem".

## Review Focus

- Staff with no view on a screen must not receive that key (test `navCountsFor` with a staff perm list).
- Redemptions count excludes requests waiting on the customer/agent (Pending, TokenValidated).
- `transfer_not_received` must not fire inside the late-arrival allowance (2 h after expiry) or for intents older than 48 h.
- Auto-debit failure notifies once per attempt (dedupe on attempt reference) and says "paused" when paused.
- A document re-upload then re-rejection notifies again (key includes `uploadedAt`).

---

### Task 1: Nav counts (staff + agent)

**Files:** Create `src/lib/nav-counts.ts`, `src/app/api/admin/nav-counts/route.ts`; modify `src/app/superadmin/_components/AdminShell.tsx`,
`src/app/api/agent/request-counts/route.ts`, `src/app/dashboard/layout.tsx`; test `tests/nav-counts.test.ts`.

- Produces: `NAV_COUNT_SCREENS: Record<NavCountKey, ScreenKey>`, `visibleCountKeys(perms: readonly Perm[]): NavCountKey[]`,
  `navCounts(client, keys): Promise<Partial<Record<NavCountKey, number>>>`, `OFFICE_REDEMPTION_STATUSES`.
- Keys: `withdrawals, bankTransfers, redemptions, agents, reports, agentRequests, customerRequests, loans`.
- [ ] Test `visibleCountKeys` (owner → all; staff with `withdrawals:view` only → `['withdrawals']`), and that
  `OFFICE_REDEMPTION_STATUSES` excludes `Pending`/`TokenValidated`.
- [ ] Implement; route uses `requireAdminArea` + `actorPermissions`; AdminShell polls every 60 s while visible + on path change.
- [ ] Agent: `request-counts` adds `redeemWaiting` (status `TokenValidated`, agentId); layout passes `badges.redeem`.

### Task 2: Catalogue + live paths

**Files:** `src/lib/notifications.ts`, `src/app/api/agent/withdrawal/route.ts`, `src/lib/customer-settle.ts` (`sendToReview`),
`src/lib/auto-debit-failure.ts`, `src/app/api/superadmin/agents/[id]/documents/approve/route.ts`, `src/lib/registration-fee.ts`;
test `tests/notifications.test.ts`.

- New kinds/builders: `withdrawalRequested`, `transferInReview`, `transferNotReceived`, `autoDebitFailed`,
  `documentApproved`, `documentRejected`, `registrationFeePaid`.
- [ ] Tests: each builder's recipient, href and dedupeKey; `autoDebitFailed({paused:true})` title mentions paused.
- [ ] Wire each into its write, inside the same transaction where one exists.

### Task 3: Sweep

**Files:** `src/lib/notification-sweep.ts`; test `tests/notification-sweep.test.ts`.

- [ ] Backfill: withdrawals requested, review intents (from `payment_needs_manual_review` audit rows), failed auto-debit
  attempts, approved documents, fee-paid transactions. Scheduled: `transferNotReceived` for transfer intents still Pending
  whose `expiresAt + LATE_ALLOWANCE_MS` passed within the last 48 h.
- [ ] Test the not-received window edges.

### Task 4: Verify

- [ ] `npx tsx --test tests/notification*.test.ts tests/nav-counts.test.ts`, `npx tsc --noEmit` (compare to known errors), 360px check of the admin sidebar and agent bottom nav.
