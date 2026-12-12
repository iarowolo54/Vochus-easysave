# Spin & Win Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public prize wheel for people new to Vochus: one spin, a pool-funded cash prize held for 48 h, claimed by signing up online (no plan), paid into the bonus balance and withdrawable straight away.

**Architecture:** Pure rules (weighted pick, wheel validation, settings parsing, hold decisions) in `src/lib/spin.ts`; database steps in `src/lib/spin-play.ts`; public routes under `/api/spin`; admin routes under `/api/admin/spin`; the claim hooks into the existing `/api/customer/enroll`. The pool is `PlatformWallet` type `spin_pool` holding the **free** balance (held prizes are already taken out).

**Tech Stack:** Next 16 App Router, Prisma + SQLite, node:test via tsx, plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-12-spin-and-win-design.md`

## Global Constraints

- Ships OFF: setting `spin.enabled` false until super admin turns it on.
- House agent default `AGT-00005`; hold 48 h default.
- 2–12 slices; label ≤ 18 chars; kind `prize` | `none` | `again`; prize amount whole naira 1–100,000; chance whole number 0–1000; colour `#rrggbb`.
- Randomness and tokens from `node:crypto` only.
- Every pool movement is audited (`logAudit`, actor "Developer"/admin name/System as appropriate) with amount and balance after.
- Money rounded with `money()`; balance changes are conditional `updateMany`/increments inside `$transaction`.
- Admin routes: `requirePermission('rewards', 'view'|'manage')`.
- No emoji icons; use `Icons` from `src/components/ui/icons`. Works at 360px.
- Customer wording: "Redeem" is not used here; the prize is "your Spin & Win prize" in the bonus balance.
- Never create a plan for a spin sign-up.
- New email goes through the email-designer subagent.
- Run unit tests only (`npx tsx --test tests/<file>.test.ts`); `*.int.test.ts` write to the local dev.db.

## Review Focus

1. **Pool runs dry between spin and email entry** — the holder sees "Sorry, the prizes have all gone" and nothing is held; never a negative pool. (Task 2 `holdDecision` test.)
2. **Two tabs claiming the same play / double-submit of sign-up** — prize credited once (conditional `Held→Claimed` update, count checked). (Task 3.)
3. **Email typed at claim already has an account (any case/spaces)** — refused with the "new users only" message; compare normalised. (Task 4.)
4. **Hold expires mid sign-up** — account still created, response says the prize ran out, pool already got it back or gets it back tonight. (Task 3 + Task 7.)
5. **Admin edits the wheel while prizes are held** — held plays keep their copied label/amount. (Task 1: play stores label/amount; Task 9 test.)

---

### Task 1: Schema, settings and pure wheel rules

**Files:**
- Modify: `prisma/schema.prisma` (new models)
- Create migration: `npx prisma migrate dev --name spin_and_win`
- Create: `src/lib/spin.ts`
- Test: `tests/spin.test.ts`

**Interfaces — Produces:**
```ts
// schema
model SpinSlice { id String @id @default(cuid()); position Int; label String; kind String; amount Float @default(0); chance Int; color String; createdAt DateTime @default(now()); updatedAt DateTime @updatedAt }
model SpinPlay  { id String @id @default(cuid()); token String @unique; sliceId String?; label String; kind String; amount Float @default(0)
                  /// Lost | Again | Won | Held | Claimed | Expired
                  status String; spinsUsed Int @default(1); email String?; heldUntil DateTime?; customerId String? @unique
                  createdAt DateTime @default(now()); updatedAt DateTime @updatedAt
                  @@index([status, heldUntil]) @@index([email]) }

// src/lib/spin.ts
export type SpinKind = 'prize' | 'none' | 'again'
export type Slice = { id: string; label: string; kind: SpinKind; amount: number; chance: number; color: string }
export type SpinSettings = { enabled: boolean; houseAgentCode: string; holdHours: number }
export const SPIN_SETTINGS_KEY = 'spinAndWin'
export const SPIN_DEFAULTS: SpinSettings = { enabled: false, houseAgentCode: 'AGT-00005', holdHours: 48 }
export const SPIN_POOL = 'spin_pool'
export function parseWheel(body: unknown): { ok: true; slices: Omit<Slice, 'id'>[] } | { ok: false; error: string }
export function parseSpinSettings(body: unknown): { ok: true; value: SpinSettings } | { ok: false; error: string }
export function eligibleSlices(slices: Slice[], poolFree: number): Slice[]   // drops prize slices with amount > poolFree and chance 0
export function pickSlice(slices: Slice[], poolFree: number, rand: number): Slice | null  // rand in [0,1); null = closed
export function isOpen(settings: SpinSettings, slices: Slice[], poolFree: number): boolean // enabled && some eligible prize slice
```

- [ ] **Step 1: Write failing tests** in `tests/spin.test.ts`:
  - `pickSlice` with chances `[1,1,2]` and `rand` 0, 0.3, 0.5, 0.99 returns slices 0, 1, 2, 2.
  - a ₦20,000 prize slice is never returned when `poolFree` is 10,000 (loop rand 0..0.99 step 0.01).
  - returns `null` when no prize slice fits the pool (only `none`/`again` left) — the game is closed.
  - `parseWheel` refuses 1 slice and 13 slices, a 19-char label, a prize with amount 0, a bad colour, all chances 0; accepts the demo's 7 slices with chances set.
  - `parseSpinSettings` refuses holdHours 0 and 337, a house agent code not matching `/^AGT-\d{5}$/`.
- [ ] **Step 2:** `npx tsx --test tests/spin.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Add models, run the migration, implement `src/lib/spin.ts`. `pickSlice`: sum chances of `eligibleSlices`, walk cumulative weights with `rand * total`; return `null` if `isOpen` would be false.
- [ ] **Step 4:** tests PASS.
- [ ] **Step 5:** Commit `feat(spin): wheel schema and rules`.

### Task 2: Spin, hold and pool in the database

**Files:**
- Create: `src/lib/spin-play.ts`
- Test: `tests/spin-play.test.ts` (pure decisions only)

**Interfaces — Consumes:** Task 1. **Produces:**
```ts
export async function getSpinSettings(client: PrismaClient): Promise<SpinSettings>
export async function saveSpinSettings(client: PrismaClient, v: SpinSettings, actor: { actorId?: string; actorName: string }): Promise<void>
export async function poolState(client: PrismaClient): Promise<{ free: number; held: number }>
export async function spin(client: PrismaClient, token: string | null, rand: number): Promise<
  | { ok: true; token: string; sliceId: string; label: string; kind: SpinKind; amount: number; status: 'Lost' | 'Again' | 'Won' }
  | { ok: false; reason: 'closed' | 'used' }>
export function holdDecision(play: { status: string; amount: number; email: string | null } | null, poolFree: number):
  'ok' | 'not_won' | 'already_held' | 'pool_empty'
export async function holdPrize(client: PrismaClient, token: string, email: string, now: Date): Promise<
  { ok: true; heldUntil: Date; amount: number } | { ok: false; reason: 'not_won' | 'already_held' | 'pool_empty' | 'email_taken' | 'email_used' }>
export async function claimSpinPrize(tx: Prisma.TransactionClient, token: string, customer: { id: string; email: string; firstName: string }, now: Date):
  Promise<{ claimed: true; amount: number } | { claimed: false; reason: 'expired' | 'not_held' | 'wrong_email' }>
export async function releaseExpiredHolds(client: PrismaClient, now: Date): Promise<number>
export async function adjustPool(client: PrismaClient, delta: number, note: string, actor: { actorId?: string; actorName: string }): Promise<{ ok: true; free: number } | { ok: false; error: string }>
```

Rules:
- `spin`: no token → new play (token = `randomBytes(24).toString('base64url')`). Token with status `Again` → spin again on the same row, `spinsUsed + 1`. Any other existing status → `used`. A `prize` result sets `Won` (nothing held yet).
- `holdPrize`: email normalised with the existing `normalizeEmail`; `email_taken` if any Customer/Agent/StaffUser/SuperAdmin has it (reuse the uniqueness helper the enrol route uses); `email_used` if another SpinPlay with that email is `Held`/`Claimed`. Then one `$transaction`: `platformWallet.updateMany({ where: { type: SPIN_POOL, balance: { gte: amount } }, data: { balance: { decrement } } })`, count 0 → `pool_empty`; `spinPlay.updateMany({ where: { token, status: 'Won' } ... status 'Held', email, heldUntil })`, count 0 → throw to roll back. Audit `spin_prize_held`.
- `claimSpinPrize`: `updateMany({ where: { token, status: 'Held', email, heldUntil: { gt: now } }, data: { status: 'Claimed', customerId } })`; on count 1 increment `customer.walletBalance`, create `CustomerWalletEntry` type `spin_prize` ref `genTxnRef('SW')`, `// notify: spinPrizeWon` then `notify(tx, notifications.spinPrizeWon(...))`, audit `spin_prize_claimed`.
- `releaseExpiredHolds`: per expired row, conditional `Held→Expired` then pool increment, audit `spin_prize_expired`.
- `adjustPool`: take-out cannot exceed `free`; audit `spin_pool_topup` / `spin_pool_takeout` with note and balance after. Creates the `spin_pool` row with 0 if missing.

- [ ] **Step 1: Failing tests** for `holdDecision`: `null` → `not_won`; `Lost` → `not_won`; `Held` → `already_held`; `Won` amount 5,000 with poolFree 4,999 → `pool_empty`; with 5,000 → `ok`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement `src/lib/spin-play.ts` per the rules above.
- [ ] **Step 4:** tests PASS; `npx tsc --noEmit` shows no new errors in `src/lib/spin*.ts`.
- [ ] **Step 5:** Commit `feat(spin): spin, hold, claim and pool`.

### Task 3: Notification kind and safety net

**Files:** Modify `src/lib/notifications.ts`, `src/lib/notification-tone.ts`, `src/lib/notification-sweep.ts`; Test `tests/spin-notice.test.ts`.

**Produces:** kind `'spin_prize_won'`; `notifications.spinPrizeWon(f: { playId: string; customerId: string; amount: number }): NotificationEvent[]` → title `Your Spin & Win prize of ${naira(amount)} is in`, body `You can send it to your bank now.`, href `/customer/referral`, dedupeKey `spin-prize:${playId}`. Tone `['in', 'gift']`. Sweep: rebuild from `SpinPlay` rows `Claimed` in the window.

- [ ] **Step 1:** failing test: the event's title, href and dedupeKey for `{ playId: 'p1', customerId: 'c1', amount: 5000 }`; sweep `backfillEvents` with one claimed play returns that event.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS, plus `npx tsx --test tests/notification-coverage.test.ts` PASS.
- [ ] **Step 5:** Commit `feat(spin): prize notification`.

### Task 4: Public spin API

**Files:** Create `src/app/api/spin/route.ts` (GET wheel + state, POST spin), `src/app/api/spin/claim/route.ts` (POST email → hold + email); add `spinRateLimiter` + `SPIN_LIMIT = { perIp: 30, windowMs: 60 * 60_000 }` to `src/lib/rate-limit.ts`.

- GET: `{ open, slices: [{ id, label, kind, color }] (no chances/amounts beyond label), play: { status, label, amount, heldUntil } | null }` read from cookie `spin_token` (httpOnly, sameSite lax, secure in prod, 30 days).
- POST `/api/spin`: rate limit by `clientIp(req)`; `spin(prisma, cookieToken, randomInt(0, 1e9) / 1e9)`; set cookie; return `{ sliceId, label, kind, amount, status }`. `closed` → 409 `{ error: 'Spin & Win is closed right now.' }`; `used` → 409 `{ error: 'You have already used your spin.' }`.
- POST `/api/spin/claim` `{ email }`: `holdPrize`; messages — `email_taken`: "This email already has a Vochus account. Spin & Win is for new users."; `email_used`: "This email has already claimed a prize."; `pool_empty`: "Sorry, the prizes have all gone."; on ok return `{ link: '/customer/enroll?spin=<token>', heldUntil, amount }` and send the claim email (Task 5) fire-and-forget.
- [ ] Steps: implement; manual check with curl against `npx next dev --webpack -p 3000` (spin twice → second is 409 used; claim with an existing customer's email → taken). Commit `feat(spin): public spin and claim API`.

### Task 5: Claim email

- [ ] Hand to the **email-designer** subagent: a `spinClaimEmail({ amount, link, heldUntil })` in `src/lib/spin-email.ts` using `emailMessage`/`emailAction` like the enrol welcome email; subject "Claim your ₦X Spin & Win prize"; states the 48 h deadline in WAT; one button to the link. Its own test in `tests/spin-email.test.ts` (subject has the amount, link present, no token other than the link). Commit `feat(spin): claim email`.

### Task 6: Public page `/spin`

**Files:** Create `src/app/spin/page.tsx`, `src/app/spin/spin.css`; component `src/app/spin/Wheel.tsx` (canvas, draws slices from GET, animates to the returned `sliceId` ~4.3 s ease-out).

- States: loading; closed; ready; spinning; result dialog — prize (amount, email field, "Claim my prize" → shows "We've sent the link to <email>" + "Sign up now" button to the link), try again ("Spin again"), no prize; already used (shows the stored result and, if Held, the sign-up button and deadline); error.
- Not in the proxy matcher (public). `100dvh`, tap targets ≥ 44 px, 360px layout.
- [ ] Check at 360px including the dialog (memory: always). Commit `feat(spin): public wheel page`.

### Task 7: Sign-up with a spin claim

**Files:** Modify `src/app/api/customer/enroll/route.ts`, `src/app/customer/enroll/page.tsx`; Create `GET /api/spin/claim-info?token=` in `src/app/api/spin/claim-info/route.ts` returning `{ email, amount, heldUntil, agentName }` for a `Held` unexpired play, else 410.

Server (`enroll`), when body has `spin` (string):
- Look up the play; `Held`, unexpired, `normalizeEmail(email) === play.email`, else 400 "This prize link has run out or doesn't match this email." **Except** expired: continue the sign-up without a prize (Review Focus 4) and return `spinPrize: { claimed: false, reason: 'expired' }`.
- Agent = `getSpinSettings().houseAgentCode` looked up by `agentId`; ignore `aid`, `ref`, `r`.
- Skip all plan validation and creation (`cadence`, `plans`, flexible, amounts); `customer.create` without `savingsPlans`.
- After create: `prisma.$transaction(tx => claimSpinPrize(tx, spin, customer, new Date()))`; include `spinPrize` in the response. Audit details say "via Spin & Win, no plan".
- Welcome email rows: no Plan/Saving row for spin sign-ups.

Page (`enroll/page.tsx`), when `?spin=` present: fetch claim-info; show a banner "Sign up to claim your ₦X prize" with the deadline; email pre-filled and read-only; `SECTIONS` without "Savings plan"; after success go to `/customer/referral` (where the bonus balance and withdraw live) instead of the plan screen. 410 → "This prize link has run out" with a link to `/spin`.

- [ ] Test (`tests/spin-enrol.test.ts`, pure): extract `spinEnrolRules(play, email, now)` into `src/lib/spin.ts` returning `'ok' | 'expired' | 'mismatch' | 'missing'`; test each. Then implement; manual run-through on dev at 360px. Commit `feat(spin): claim by sign-up without a plan`.

### Task 8: Customer with no plan

- [ ] Sign in as a spin sign-up on dev; open dashboard, save, transactions, referral, settings at 360px. Fix any screen that assumes a plan exists (empty state: "You don't have a savings plan yet" + Start a plan). Show `spin_prize` entries as "Spin & Win prize" in the bonus history (`src/app/customer/referral` and wherever `referral_bonus` entry types are labelled — `grep -rn "'referral_bonus'" src/app src/lib`). Agent AGT-00005's customer list copes with a no-plan customer. Commit `fix(spin): screens work for a customer with no plan`.

### Task 9: Super admin — Rewards → Spin & Win

**Files:** Create `src/app/api/admin/spin/route.ts` (GET everything; PUT settings), `src/app/api/admin/spin/wheel/route.ts` (PUT slices — replace all in one transaction), `src/app/api/admin/spin/pool/route.ts` (POST `{ delta, note }`), `src/app/api/admin/spin/plays/route.ts` (GET paged, filter status); `src/app/superadmin/rewards/SpinAndWin.tsx`; add a tab in `src/app/superadmin/rewards/page.tsx` like `ReferralBonus`.

- Shows: on/off, house agent code (validated to exist and be Active on save), hold hours; pool free / held / paid out to date; Add to pool / Take out modal with note; wheel editor (rows: label, kind, amount for prize, chance with live %, colour, up/down, remove; add row; preview via `Wheel.tsx`); plays table (date, result, email, status, customer ID) with totals spins/wins/claimed/paid.
- Turning on is refused when `isOpen` would be false ("Add money to the pool and at least one prize the pool can cover").
- [ ] Test: `tests/spin.test.ts` add — saving a new wheel doesn't change a held play's amount (pure: held play stores amount; assert `claimSpinPrize` credits `play.amount` — covered by reading amount from the play row, note in code). Implement; check at 360px and desktop. Commit `feat(spin): super admin settings, pool and wheel editor`.

### Task 10: Nightly release

- [ ] In `src/app/api/cron/daily/route.ts` add a try block calling `releaseExpiredHolds(prisma, now)`, logging `spin_holds_released` with the count when > 0, like the referral catch-up. Commit `feat(spin): nightly release of expired holds`.

### Task 11: Final checks

- [ ] `npx tsc --noEmit` — no new errors vs the known baseline.
- [ ] `npx tsx --test tests/spin*.test.ts tests/notification-coverage.test.ts tests/sms-sites.test.ts` PASS.
- [ ] End-to-end on dev: admin tops up ₦50,000, sets wheel, turns on → spin in a private window → win → claim with a new email → sign up (no plan step) → bonus balance shows the prize + notification → request withdrawal → appears in Bonus withdrawals. Then a second spin in the same browser is refused.
- [ ] Code review (`code-reviewer`) and security review (`security-auditor`) of the branch, since it is public and moves money.
- [ ] Deploy needs a schema change: `prisma migrate deploy` (runs in `deploy.sh`). Ships off.
