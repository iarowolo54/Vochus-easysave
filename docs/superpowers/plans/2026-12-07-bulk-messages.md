# Bulk SMS and Email Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A super-admin page that sends one SMS and/or email to a chosen group of customers/agents, now or at a set time, showing pages and ₦ cost before sending, with a history of every send.

**Architecture:** A send is stored as `BulkMessage` (filters, channel mode, texts, schedule) plus one `BulkMessageRecipient` row per person written when it starts. A worker claims recipient rows with conditional updates and sends them; it is kicked with `after()` from the route and resumed every minute by a cron route, so restarts and two PM2 instances are safe. Pure helpers (page counting, audience rules, placeholders) are unit-tested; routes stay thin.

**Tech Stack:** Next 16 App Router route handlers, Prisma 5 + SQLite, node:test via `npx tsx --test`, KudiSMS (`src/lib/kudisms.ts`), nodemailer (`src/lib/mail.ts`) + `renderEmail` (`src/lib/email-template.ts`), plain CSS in `src/app/superadmin/admin.css`.

**Spec:** `docs/superpowers/specs/2026-12-07-bulk-messages-design.md`

## Global Constraints

- Permission screen key `bulk-messages`, label `Send SMS or email`, group `Messages`; view = history, manage = send/edit/cancel/retry. Every route calls `requirePermission('bulk-messages', …)` first.
- Channel modes, exact keys: `usual` (default) · `sms` · `email` · `both`. Usual rule: cash (offline) customer → SMS; online customer → email if `emailVerifiedAt` set, else SMS; agent → SMS.
- Placeholders, exact spelling: `{first name}`, `{referral code}` (customers only; agents get the code placeholder removed).
- SMS pages: GSM-7 ≤160 = 1, else ceil(len/153); Unicode ≤70 = 1, else ceil(len/67); GSM extended chars (`^{}\[~]|€`) count 2.
- Schedule: Lagos time (UTC+1, no DST), ≥5 minutes and ≤30 days ahead; 21:00–07:00 Lagos warns, never blocks.
- Every `sendSMS(` has `// sms: bulk message chosen by the super admin` within 3 lines above (tests/sms-sites.test.ts).
- No code, OTP, token or password in any bulk text. No new `any`. Money via `money()` from `src/lib/wallet-guard.ts`.
- Anything done on the live system is recorded as actor "Developer"; admin-initiated sends record the admin's name.
- Unit tests only (`*.test.ts`), never `*.int.test.ts` runs against local dev.db by default.

## Review Focus

1. **Double send** — double-clicked Send, two PM2 instances, or cron + `after()` racing on one send: each recipient gets exactly one message. (Task 5 test `claims are exclusive`.)
2. **Message that changes pages per person** — a long first name or Unicode name pushes one person to 2 pages; cost must count per person. (Task 2 test `pages counted per recipient`.)
3. **Scheduled send whose balance can't cover it at send time** — nothing sent, status `NotSent`, reason shown. (Task 5 test `low balance stops whole send`.)
4. **Group resolves to zero people / everyone skipped** — confirm is refused with a plain message, no empty send stored. (Task 3 test `empty audience`.)
5. **Edit or cancel racing the start** — editing a send that the cron has just started must fail cleanly ("It has already started"). (Task 4 test `edit after start is refused`.)

---

### Task 1: Data model, permission, settings

**Files:**
- Modify: `prisma/schema.prisma` (new models), `src/lib/permissions.ts` (SCREENS entry after `messages`)
- Create: migration via `npx prisma migrate dev --name bulk_messages`; `src/lib/bulk-message-settings.ts`
- Test: `tests/bulk-message-settings.test.ts`

**Interfaces:**
- Produces:
  - `model BulkMessage { id, status String @default("Scheduled") /* Scheduled | Sending | Done | NotSent | Cancelled */, filters String /* JSON BulkFilters */, channelMode String, smsText String?, emailSubject String?, emailBody String?, scheduledAt DateTime, startedAt DateTime?, finishedAt DateTime?, notSentReason String?, estPeople Int, estSmsPages Int, estCost Float, sentCount Int @default(0), failedCount Int @default(0), smsPagesSent Int @default(0), idemKey String @unique, createdById String?, createdByName String, createdAt DateTime @default(now()), updatedAt @updatedAt, recipients BulkMessageRecipient[]; @@index([status, scheduledAt]) }`
  - `model BulkMessageRecipient { id, bulkMessageId, kind String /* customer | agent */, personId String, displayId String, name String, channel String /* sms | email */, to String, body String /* final text, placeholders filled */, pages Int @default(0), status String @default("Waiting") /* Waiting | Sending | Sent | Failed */, error String?, sentAt DateTime?; @@unique([bulkMessageId, channel, to]); @@index([bulkMessageId, status]) }`
  - `getBulkSettings(client): Promise<{ smsPricePerPage: number; emailDailyLimit: number }>` (PlatformSetting key `bulkMessages`, defaults `{ smsPricePerPage: 0, emailDailyLimit: 300 }`)
  - `parseBulkSettings(body: unknown): { ok: true; value } | { ok: false; error: string }` — price 0–100 (₦, 2 dp), limit 1–100000 integer.

- [ ] **Step 1: Write failing tests** — `parseBulkSettings({ smsPricePerPage: 2.8, emailDailyLimit: 300 })` ok; `-1`, `101`, `'abc'` price → error; `0` limit → error; defaults returned for a missing row (inject a fake `platformSetting.findUnique` returning null).
- [ ] **Step 2: Run** `npx tsx --test tests/bulk-message-settings.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** schema + migration, permission entry `{ key: 'bulk-messages', label: 'Send SMS or email', group: 'Messages', actions: VM, manageNote: 'Send, schedule, edit and cancel bulk SMS and email; sending SMS costs money' }`, and the settings module.
- [ ] **Step 4: Run** the test and `npx tsx --test tests/admin-guard.test.ts tests/permissions*.test.ts` — expect PASS.
- [ ] **Step 5: Commit** `feat(bulk-messages): tables, permission screen and price/limit settings`.

### Task 2: SMS page counting and the Unicode fix

**Files:**
- Create: `src/lib/sms-pages.ts`
- Test: `tests/sms-pages.test.ts`

**Interfaces:**
- Produces:
  - `smsPages(text: string): { chars: number; pages: number; unicode: boolean }`
  - `unicodeCulprits(text: string): string[]` — distinct characters that force Unicode, in order of first appearance.
  - `makeGsmSafe(text: string): string` — `₦`→`N`, `‘’`→`'`, `“”`→`"`, `–—`→`-`, `…`→`...`, removes emoji and any other non-GSM character.

- [ ] **Step 1: Write failing tests:**
  - `smsPages('a'.repeat(160))` → `{ chars: 160, pages: 1, unicode: false }`; 161 → pages 2; 306 → 2; 307 → 3.
  - `smsPages('₦' + 'a'.repeat(69))` → pages 1, unicode true; 71 chars → 2; 134 → 2; 135 → 3.
  - `smsPages('{'.repeat(80))` → chars 160, pages 1; 81 → pages 2 (extended chars count 2).
  - The 2026-12-07 promo text (154 chars) → 1 page; the original with `🎉` and `₦500` → unicode true, pages 3.
  - `unicodeCulprits('Hi 🎉 ₦500 “x”')` → `['🎉', '₦', '“', '”']`.
  - `makeGsmSafe('🎉 Earn ₦500 – it’s “free”…')` → `' Earn N500 - it\'s "free"...'` and `smsPages` of the result has `unicode: false`.
  - **pages counted per recipient:** promo template filled with a 3-char vs 40-char first name gives 1 vs 2 pages.
- [ ] **Step 2: Run** `npx tsx --test tests/sms-pages.test.ts` — FAIL.
- [ ] **Step 3: Implement.** Use the GSM 03.38 basic set and extension set as two string constants; iterate by code point (`for…of`) so emoji count once.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(bulk-messages): SMS page counting and one-tap GSM fix`.

### Task 3: Audience — filters, channel rule, placeholders, resolve

**Files:**
- Create: `src/lib/bulk-audience.ts`
- Test: `tests/bulk-audience.test.ts`

**Interfaces:**
- Consumes: `smsPages` (Task 2), `ensureReferralCode` (`src/lib/referral-code.ts`).
- Produces:
  - `type BulkFilters = { groups: ('cash' | 'online' | 'agents')[]; agentIds: string[]; states: string[]; lgas: string[]; status: 'active' | 'notActive' | 'any'; noSavingDays: number | null; pickedCustomerIds: string[]; pickedAgentIds: string[] }`
  - `type ChannelMode = 'usual' | 'sms' | 'email' | 'both'`
  - `parseBulkRequest(raw: unknown, now: Date): { ok: true; value: { filters: BulkFilters; channelMode: ChannelMode; smsText: string | null; emailSubject: string | null; emailBody: string | null; scheduledAt: Date | null; idemKey: string } } | { ok: false; errors: Record<string, string> }` — limits: SMS ≤ 918 chars (6 GSM pages), subject ≤ 120, email body ≤ 5000; `scheduledAt` null = now, else 5 min–30 days ahead; texts required for the channels the mode can use; `idemKey` 8–64 chars `[A-Za-z0-9-]`.
  - `channelsFor(p: Person, mode: ChannelMode): ('sms' | 'email')[]` where `type Person = { kind: 'customer' | 'agent'; type?: string; phone: string | null; email: string | null; emailConfirmed: boolean }`. `email` mode only uses a confirmed email; `both` sends SMS + confirmed email.
  - `fillPlaceholders(text: string, v: { firstName: string; referralCode: string | null }): string` — case-insensitive, tolerates extra spaces inside braces; missing code → placeholder removed and double spaces collapsed.
  - `resolveAudience(client: PrismaClient, f: BulkFilters, mode: ChannelMode, texts: { smsText: string | null; emailSubject: string | null; emailBody: string | null }, opts: { assignCodes: boolean }): Promise<{ recipients: Draft[]; skipped: { reason: 'no phone' | 'no confirmed email' | 'duplicate number' | 'duplicate email'; name: string; displayId: string }[] }>` where `Draft` matches `BulkMessageRecipient` create fields minus ids/status. Customers exclude `status: 'Converted'`; `notActive` = any status other than `Active`; `noSavingDays` = no `Transaction` with `type in ['saving','registration_savings']` and `createdAt >= now - N days`. Phone dedupe after stripping spaces. Codes created (`ensureReferralCode`) only when `assignCodes` and the SMS/email text contains `{referral code}`; on preview (`assignCodes: false`) a missing code is estimated as 6 characters.
  - `estimate(recipients: Draft[], pricePerPage: number): { people: number; sms: number; email: number; smsPages: number; cost: number }`
- [ ] **Step 1: Write failing tests** (pure parts only — no DB):
  - `channelsFor` table: offline customer/usual → `['sms']`; online confirmed/usual → `['email']`; online unconfirmed/usual → `['sms']`; agent/usual → `['sms']`; online confirmed/both → `['sms','email']`; offline with unconfirmed email/email → `[]`.
  - `fillPlaceholders('Hi {First Name}, code { referral code }.', { firstName: 'Ada', referralCode: 'K7MP3Q' })` → `'Hi Ada, code K7MP3Q.'`; null code → `'Hi Ada, code .'` collapsed to single spaces.
  - `parseBulkRequest`: schedule 4 min ahead → error on `scheduledAt`; 31 days → error; no groups and no picks → error `groups`; mode `sms` without smsText → error `smsText`.
  - **empty audience:** `estimate([], 3)` → `people: 0`; the create route must refuse when `people === 0` (asserted in Task 4).
  - `estimate` with two 1-page SMS + one 2-page SMS + one email at ₦2.8 → `smsPages 4, cost 11.2`.
- [ ] **Step 2: Run** `npx tsx --test tests/bulk-audience.test.ts` — FAIL.
- [ ] **Step 3: Implement.** Query only the selected fields (never `photoUrl`); one `findMany` per kind; last-saving filter as a `transactions: { none: { … } }` relation filter.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(bulk-messages): audience filters, usual-channel rule and placeholders`.

### Task 4: Admin API — preview, create, list, detail, edit, cancel, retry, settings

**Files:**
- Create: `src/app/api/admin/bulk-messages/route.ts` (GET list, POST create), `…/preview/route.ts` (POST), `…/[id]/route.ts` (GET detail, PATCH edit), `…/[id]/cancel/route.ts`, `…/[id]/retry/route.ts`, `…/settings/route.ts` (GET/PUT), `src/lib/kudisms-balance.ts`
- Test: `tests/bulk-messages-routes.test.ts` (pure decision helpers exported from `src/lib/bulk-message-rules.ts`)

**Interfaces:**
- Consumes: Tasks 1–3; `requirePermission`, `adminActor` (`src/lib/admin-guard.ts`); `logAudit`.
- Produces:
  - `kudiBalance(): Promise<number | null>` — calls KudiSMS's balance endpoint if one exists (confirm the URL from the KudiSMS dashboard/docs during this task); returns `null` on any failure or outside production. If no endpoint exists, export it returning `null` and note it in the commit.
  - `canEdit(m: { status: string; scheduledAt: Date }, now: Date): boolean` — only `Scheduled` and `scheduledAt > now + 60s`.
  - Preview response: `{ estimate, skipped, sample: { sms?: string; emailSubject?: string; emailHtml?: string }, smsPerPerson: { pages: number; unicode: boolean; culprits: string[] }, balance: number | null, balanceShort: boolean, emailOverLimit: boolean, nightWarning: boolean }`.
  - POST create: same body as preview; returns `{ id }`. Same `idemKey` again → 200 with the existing id. Refuses `people === 0` (400 "Nobody in this group can be reached") and `balanceShort` (400). Send-now: creates the BulkMessage with `scheduledAt = now`, writes recipients in the same transaction, then `after(() => runDue())` (Task 5). Scheduled: stores filters only. Audit `bulk_message_created` with group summary, counts, est. cost, schedule.
  - PATCH: refused with 409 "It has already started" when `!canEdit` — check with a conditional `updateMany({ where: { id, status: 'Scheduled', scheduledAt: { gt: now+60s } } })` and count.
  - cancel: conditional `Scheduled → Cancelled`, audit `bulk_message_cancelled`. retry: `Failed → Waiting` for that send's rows, status back to `Sending`, `after(runDue)`; audit `bulk_message_retried`.
- [ ] **Step 1: Write failing tests** for `canEdit` (Scheduled + 2 min ahead → true; 30 s ahead → false; Sending → false) and **edit after start is refused** (`canEdit({status:'Sending',…})` false), plus a `bulkSummary(filters)` text helper (`'Cash customers of 2 agents in Lagos, active'`).
- [ ] **Step 2: Run** `npx tsx --test tests/bulk-messages-routes.test.ts` — FAIL.
- [ ] **Step 3: Implement** the helpers and routes. Narrow every body with `parseBulkRequest`; never spread it into Prisma.
- [ ] **Step 4: Run** the test — PASS; `npx tsc --noEmit` shows no errors in the new files.
- [ ] **Step 5: Commit** `feat(bulk-messages): preview, create, schedule, edit, cancel and retry routes`.

### Task 5: Sending worker and cron

**Files:**
- Create: `src/lib/bulk-send.ts`, `src/app/api/cron/bulk-messages/route.ts`
- Test: `tests/bulk-send.test.ts` (inject fakes for prisma-like store, `sendSMS`, `sendMail`, `kudiBalance`)

**Interfaces:**
- Consumes: Tasks 1–4; `sendSMS`, `sendMail`, `renderEmail`, `cronAuthorized` (`src/lib/cron-auth.ts`).
- Produces: `runDue(deps = realDeps, now = new Date()): Promise<{ started: number; sent: number; failed: number }>` —
  1. Start due sends: for each `Scheduled` with `scheduledAt <= now`, claim with `updateMany({ where: { id, status: 'Scheduled' }, data: { status: 'Sending', startedAt: now } })`; only on count 1: resolve audience (`assignCodes: true`), re-check balance — if short, set `NotSent` + `notSentReason: 'KudiSMS balance too low'` and write no recipients; else write recipients with `createMany` in chunks of 200.
  2. Send: loop `Sending` sends; claim rows one at a time with `updateMany({ where: { id: row.id, status: 'Waiting' }, data: { status: 'Sending' } })`, send, then mark `Sent`/`Failed` + error; update counters every 20 rows; 300 ms between SMS. Stop a send after 5 SMS failures in a row (leave the rest `Waiting`, so retry/cron continues). When no `Waiting`/`Sending` rows remain → `Done`, `finishedAt`.
  3. Rows stuck in `Sending` for >10 minutes (process died) go back to `Waiting` at the start of each run — note: this can resend one message at most; acceptable, documented in a comment.
  4. A module-level `running` flag stops overlapping runs in one process; the conditional claims cover the second PM2 instance.
- Cron route: `GET` with `cronAuthorized`, calls `runDue()`, returns counts; `export const dynamic = 'force-dynamic'`, `maxDuration = 300`.
- [ ] **Step 1: Write failing tests:** **claims are exclusive** (two concurrent `runDue` on a fake store with 10 rows → `sendSMS` called 10 times total); **low balance stops whole send** (balance 5, est. cost 30 → status `NotSent`, zero sends); scheduled send in the future is not started; 5 failures in a row stop with rows left `Waiting`; email rows call `sendMail` with `renderEmail` output.
- [ ] **Step 2: Run** `npx tsx --test tests/bulk-send.test.ts` — FAIL.
- [ ] **Step 3: Implement.** SMS call site:
  ```ts
  // sms: bulk message chosen by the super admin
  const res = await deps.sendSMS(row.to, row.body)
  ```
- [ ] **Step 4: Run** this test and `npx tsx --test tests/sms-sites.test.ts tests/notification-coverage.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(bulk-messages): background sender with exclusive claims, cron resume and balance check`.

### Task 6: Bulk email layout (email-designer)

**Files:**
- Create: `src/lib/bulk-message-email.ts` — `bulkMessageEmail({ subject, body, firstName }): { subject: string; html: string }` on `renderEmail`; body is plain text, paragraphs split on blank lines, HTML-escaped.
- Test: `tests/bulk-message-email.test.ts` — `<script>` in body is escaped; two paragraphs → two `<p>`; subject unchanged.

- [ ] **Step 1:** Hand the email to the **email-designer** subagent with the spec section and this interface; it writes the module and test.
- [ ] **Step 2: Run** `npx tsx --test tests/bulk-message-email.test.ts` — PASS. Wire it into Task 5's email path and Task 4's preview `emailHtml`.
- [ ] **Step 3: Commit** `feat(bulk-messages): branded bulk email`.

### Task 7: Admin page

**Files:**
- Create: `src/app/superadmin/bulk-messages/page.tsx` (+ `_components/` as needed: `AudiencePicker.tsx`, `SmsBox.tsx`, `ConfirmSheet.tsx`, `SendHistory.tsx`)
- Modify: `src/app/superadmin/_components/AdminShell.tsx` (nav item after Pop-up messages: `{ label: 'Send SMS or email', screen: 'bulk-messages', icon: 'send', href: '/superadmin/bulk-messages' }` — reuse an existing icon if `send` isn't one), `src/app/superadmin/admin.css` (`bm-*` classes), Settings page (SMS price per page, email daily limit fields under the existing settings pattern)

**Behaviour (from the spec):** Who → Channel (Usual selected, with a line per group saying what "usual" means) → Write (SMS box with live `chars · pages`, culprit warning and **Fix** button calling `makeGsmSafe`; email subject/body; placeholder chips) → **Check and send** opens the confirm sheet from `/preview` (cost table, skipped with reasons, sample, balance, night warning) → **Send now** / **Schedule** (DatePicker from `src/components/ui/DatePicker.tsx` + time). History list: status pill, when, group summary, sent/failed/waiting, est. cost; opening one shows recipients (paged 50) with errors; Edit/Cancel on Scheduled, Retry failed on Done-with-failures; `NotSent` sends pinned on top with their reason. Poll detail every 5 s while `Sending`. Generate `idemKey` with `crypto.randomUUID()` when the confirm sheet opens. Price not set (0) → the cost line reads "Set the SMS price in Settings" instead of ₦0.

- [ ] **Step 1:** Build the page; loading, empty ("No messages sent yet") and error states on every fetch.
- [ ] **Step 2:** Check at 360 px and desktop, including the confirm sheet and history detail, with the UI check recipe (throwaway worktree, seeded admin, same-origin iframe). Fix overflow.
- [ ] **Step 3:** `npx tsc --noEmit` — no errors in new/changed files.
- [ ] **Step 4: Commit** `feat(bulk-messages): Send SMS or email page with live page count, confirm sheet and history`.

### Task 8: Whole-branch check and release notes

- [ ] **Step 1:** `npx tsx --test tests/sms-pages.test.ts tests/bulk-*.test.ts tests/sms-sites.test.ts tests/notification-coverage.test.ts` — all PASS.
- [ ] **Step 2:** `/verify` (tsc + build) — tsc errors only the known baseline; build passes.
- [ ] **Step 3:** Code review (code-reviewer + security-auditor: admin routes, paid sends, idempotency).
- [ ] **Step 4:** Release steps for the owner (not run without approval): deploy main tip with the `bulk_messages` migration; add server crontab line `* * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://<app-domain>/api/cron/bulk-messages >/dev/null` next to the bank-alerts line; set the SMS price in Settings; grant `bulk-messages` to roles that need it; first real send to a small hand-picked group.
- [ ] **Step 5:** Update the board and memory.
