# Business Reports (PDF + Excel) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Super admin downloads five designed reports (daily deposit, weekly/monthly, redemption, agent performance, single agent) as PDF and Excel, for any period, all agents or one, with cash and online always split.

**Architecture:** Pure builders turn raw rows into one renderer-neutral `ReportModel` (blocks: tiles, tables, bars, notes). One PDF renderer (`pdfkit`) and one Excel renderer (`exceljs`) draw any model, so every report looks the same and both formats carry identical figures. A thin loader fetches the rows with a fixed number of grouped queries; a nightly snapshot records funds held, with a rebuild from transactions for dates before snapshots existed.

**Tech Stack:** Next 16 App Router route handlers, Prisma + SQLite, `pdfkit` (installed), `exceljs` (new), `node:test` via `tsx` (`NEXTAUTH_SECRET=test npx tsx --test tests/<file>`).

**Spec:** `docs/superpowers/specs/2026-12-04-business-reports-design.md` · Visual: https://claude.ai/artifact/6D2SByYVukSZFw1dyfptH1

## Global Constraints

- All day boundaries Africa/Lagos (WAT); range = `[start of from, start of to+1)`; range cap 366 days.
- Cash vs online = `Customer.type` (`offline` → cash, `online` → online). Every money figure shown split, plus total.
- Money rounded with `money()` from `src/lib/wallet-guard.ts`; displayed `₦1,240,500` (no kobo unless non-zero; negatives `−₦9,120,500`).
- Commission / platform income read from `CommissionLedger`, never re-derived (`.claude/rules/backend-api.md`).
- Never select base64 columns (`Agent.photoUrl`, documents) or `EarlyRedemption.token` / `tokenExpiry`.
- No per-agent / per-customer query loops: fixed number of `findMany` / `groupBy` per report.
- New permission screen key `business-reports`, label "Business reports", group "Money", actions view only. Do not reuse `reports` ("Problems reported").
- Every download → `logAudit({ action: 'report_downloaded', entity: 'report', entityId: reportNo, details })`; actor from `adminActor(session)`. Live-system actor label is "Developer" when we run it by hand (memory), never "Claude".
- Report number `RPT-<yyyymmdd of generation, WAT>-<4 chars A–Z0–9 from node:crypto randomInt>`.
- PDF: A4 portrait, 48pt side margins, brand green `#17783a`, ink `#0f2a1d`, muted `#5e6b64`, online navy `#24407c`, total-row tint `#e7f3ea`, header-row tint `#f3f5f2`, red `#b42318`. Layout per the artifact.
- No new `any` / `as any`; `@ts-expect-error <reason>` only.
- Run unit tests only (`*.test.ts`), not `*.int.test.ts` (they write local `dev.db`).

## Review Focus

1. **A period with no activity** (Sunday, new agent, future date) → report still renders: zeros, "No deposits in this period" in place of empty tables, no division by zero in % / change figures ("—" when previous is 0). Test in Tasks 5 and 8.
2. **A list longer than one page** (a month's deposits: thousands of rows) → table continues across pages with its header repeated, footer "Page X of Y" correct, memory flat. Test in Task 8.
3. **A deposit type or redemption status the mapping doesn't know** → counted under "Other", never dropped, so totals still match the database sum. Test in Task 3.
4. **Online saver paid by an agent** (`paidByAgentId` set) → counted once, as online, under method "Agent paid for online saver", credited to the customer's agent in "By agent". Test in Task 5.
5. **One agent's report run for an agent ID that doesn't exist, or a staff user without `business-reports:view`** → 404 / 403 before any query. Test in Task 10.

---

## File structure

| File | Responsibility |
|---|---|
| `src/lib/reports/period.ts` | WAT ranges, presets, previous period, working days |
| `src/lib/reports/classify.ts` | deposit type/method buckets, redemption status groups, saver kind |
| `src/lib/reports/model.ts` | `ReportModel` / `Block` / `Cell` types + small constructors |
| `src/lib/reports/format.ts` | naira, counts, %, change arrows, WAT dates/times |
| `src/lib/reports/funds.ts` | funds-held totals now, rebuild at a past date, snapshot write, drift check |
| `src/lib/reports/load.ts` | the only file that queries Prisma for reports → `ReportRows` |
| `src/lib/reports/build-daily.ts`, `build-period.ts`, `build-redemption.ts`, `build-agent.ts`, `build-performance.ts` | pure: `ReportRows` → `ReportModel` |
| `src/lib/reports/pdf.ts` | `ReportModel` → PDF `Buffer` |
| `src/lib/reports/xlsx.ts` | `ReportModel` → `.xlsx` `Buffer` |
| `src/lib/reports/request.ts` | parse/validate query, report number, file name |
| `src/assets/reports/fonts/` | TTF with ₦ (Task 8) |
| `src/app/api/admin/business-reports/route.ts` | GET → file |
| `src/app/superadmin/reports/page.tsx` + `_components/report-downloads.tsx` | tabs + picker |
| `src/app/superadmin/agents/[id]/page.tsx` | "Report" button |

---

### Task 1: Foundations — schema, permission, config, dependency

**Files:**
- Modify: `prisma/schema.prisma` (new models; indexes on `Transaction`, `EarlyRedemption`)
- Create: migration via `npx prisma migrate dev --name business_reports`
- Modify: `src/lib/permissions.ts` (SCREENS), `next.config.ts`, `package.json`
- Test: `tests/permissions-business-reports.test.ts`

**Interfaces — Produces:**
```prisma
model FundsSnapshot      { day String @id  cashTotal Float  onlineTotal Float  total Float  planCount Int  createdAt DateTime @default(now()) }
model FundsSnapshotAgent { id String @id @default(cuid())  day String  agentId String  cash Float  online Float  @@unique([day, agentId])  @@index([agentId]) }
// Transaction: @@index([createdAt])   EarlyRedemption: @@index([requestedAt]), @@index([decidedAt])
```
Screen `{ key: 'business-reports', label: 'Business reports', group: 'Money', actions: V }`.

- [ ] **Step 1:** Test: `isPerm('business-reports:view')` true, `'business-reports:manage'` false; `SCREENS` has exactly one entry with key `business-reports`. Run → FAIL.
- [ ] **Step 2:** Add the screen to `SCREENS`. Run → PASS.
- [ ] **Step 3:** Schema edits; `npx prisma migrate dev --name business_reports`; check the SQL is only `CREATE TABLE` / `CREATE INDEX`. Restart dev server if running (check `lsof -nP -iTCP:3000 -sTCP:LISTEN`, don't kill another session's).
- [ ] **Step 4:** `npm i exceljs`; add `'pdfkit'` to `serverExternalPackages` in `next.config.ts`.
- [ ] **Step 5:** Commit (`feat(reports): snapshot tables, business-reports permission, pdfkit external, exceljs`).

### Task 2: Periods (`period.ts`)

**Interfaces — Produces:**
```ts
export type DayKey = string // 'YYYY-MM-DD' WAT
export type Range = { from: DayKey; to: DayKey; start: Date; end: Date /* exclusive */; days: number }
export type Preset = 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month'
export function rangeOf(from: DayKey, to: DayKey): Range            // throws RangeError if to < from or days > 366
export function presetRange(p: Preset, now: Date): Range             // weeks Mon–Sun
export function previousRange(r: Range): Range                      // same length, ending the day before r.from; a whole calendar month → previous calendar month
export function workingDays(r: Range): number                       // Mon–Sat
export function dayKeysOf(r: Range): DayKey[]
export function periodLabel(r: Range): string                       // 'Thursday, 3 December 2026' | 'November 2026' | '1 – 30 November 2026' | '24 – 30 November 2026'
```
Reuse `lagosKey` from `src/lib/cash-periods.ts`.

- [ ] **Step 1:** Tests in `tests/reports-period.test.ts`: `rangeOf('2026-12-03','2026-12-03').start.toISOString() === '2026-12-02T23:00:00.000Z'`, `.days === 1`; `presetRange('last-week', new Date('2026-12-04T10:00:00Z'))` → `from '2026-11-23'`, `to '2026-11-29'`; `previousRange(rangeOf('2026-11-01','2026-11-30'))` → `2026-10-01..2026-10-31`; `previousRange(rangeOf('2026-12-03','2026-12-03'))` → `2026-12-02`; `workingDays(rangeOf('2026-11-01','2026-11-30')) === 25` (5 Sundays); `rangeOf('2026-01-01','2027-01-02')` throws; `periodLabel` for the four shapes above. Run → FAIL.
- [ ] **Step 2:** Implement. Run → PASS. Commit.

### Task 3: Classification (`classify.ts`)

**Interfaces — Produces:**
```ts
export type SaverKind = 'cash' | 'online'
export type DepositMethod = 'cash' | 'transfer' | 'agentPaid' | 'card' | 'other'
export type RedemptionGroup = 'paid' | 'waiting' | 'rejected'
export const DEPOSIT_TYPES: readonly string[]                       // Transaction.type values that are deposits into plans
export function saverKind(customerType: string | null): SaverKind  // 'online' → online, anything else → cash
export function depositMethod(t: { type: string; method: string | null; paidByAgentId: string | null }, kind: SaverKind): DepositMethod
export function redemptionGroup(status: string): RedemptionGroup | 'other'
export const METHOD_LABEL: Record<DepositMethod, string>            // 'Cash collected by agent', 'Bank transfer', 'Agent paid for online saver', 'Card / auto-debit', 'Other'
```

- [ ] **Step 1: Audit real values.** `grep -rn "type: '" src/lib src/app/api | grep -i "transaction\|saving"`, and the redemption routes for every `status:` written; on local data `sqlite3 prisma/dev.db "select type, method, count(*) from \"Transaction\" group by 1,2"` and the same for `EarlyRedemption.status`. Write the found values as a comment table at the top of `classify.ts`. Expected (verify): deposit types `saving`, `registration_savings`, `ajo_contribution`, `wallet_funding` (**not** a plan deposit — agent wallet; exclude); redemption `Redeemed`/`Approved` → paid (confirm which is final), `Pending`/`AgentApproved`/`AwaitingOTP`/`Processing`/`Finalizing` → waiting, `Rejected` → rejected.
- [ ] **Step 2:** Tests `tests/reports-classify.test.ts`: `saverKind('offline')==='cash'`, `saverKind(null)==='cash'`; `paidByAgentId` set → `'agentPaid'` regardless of method; method `'Paystack'` → `'card'`; `'Transfer'`/`'transfer'`/`'Bank transfer'` → `'transfer'`; `'Cash'`/`'cash'` on a cash saver → `'cash'`; unknown method → `'other'`; `redemptionGroup('Rejected')==='rejected'`; `redemptionGroup('Weird')==='other'`. Run → FAIL.
- [ ] **Step 3:** Implement. Run → PASS. Commit.

### Task 4: Model + format (`model.ts`, `format.ts`)

**Interfaces — Produces:**
```ts
export type Cell =
  | { t: 'text'; v: string; sub?: string; tone?: 'muted' | 'red' }   // sub = grey ID after a name
  | { t: 'money'; v: number; signed?: boolean }
  | { t: 'int'; v: number; tone?: 'red' }
  | { t: 'pct'; v: number }                                           // 0.084 → '8.4%'
  | { t: 'change'; v: number | null }                                // ▲ 8.4% / ▼ 9.1% / —
  | { t: 'bar'; v: number }                                           // 0..1
export type Column = { head: string; align: 'left' | 'right'; width?: number /* relative */ }
export type Tile = { label: string; value: string; note: string; dot?: 'cash' | 'online' }
export type Block =
  | { k: 'tiles'; hero: Tile; split?: { cash: number; online: number }; tiles: Tile[] }
  | { k: 'table'; title: string; note?: string; columns: Column[]; rows: Cell[][]; total?: Cell[]; empty: string; continues?: boolean }
  | { k: 'cols'; ratio: number[]; blocks: Block[] }
  | { k: 'bars'; title: string; note?: string; bars: { label: string; v: number; tone: 'normal' | 'pale' | 'peak' }[]; average: number; legend: string[] }
  | { k: 'profile'; name: string; id: string; line: string; rank: string }
  | { k: 'note'; title: string; text: string }
  | { k: 'pageBreak' }
export type Run = { text: string; bold?: boolean }
export type ReportKind = 'daily' | 'period' | 'redemption' | 'performance' | 'agent'
export type ReportModel = { kind: ReportKind; title: string; period: string; scope: string; finding: Run[]; blocks: Block[]; footnotes: string[] }
export type RenderMeta = { reportNo: string; generatedBy: string; generatedAt: Date }
// format.ts
export function naira(v: number, signed?: boolean): string   // '₦1,240,500', '−₦9,120,500', '₦1,240,500.50'
export function short(v: number): string                     // '₦23.2m', '₦1.49m', '₦910k'
export function changeText(now: number, prev: number): string // '▲ 8.4%', '▼ 9.1%', '—' when prev === 0
export function watTime(d: Date): string; export function watDate(d: Date): string // '07:02', '3 Dec'
export function cellText(c: Cell): string                    // shared by pdf and xlsx
```
- [ ] **Step 1:** Tests `tests/reports-format.test.ts` for each formatter with the values in the comments above, plus `naira(-0)` → `'₦0'`. FAIL → implement → PASS → commit.

### Task 5: Loader + daily builder (`load.ts`, `build-daily.ts`)

**Interfaces — Produces:**
```ts
export type DepositRow = { ref: string; at: Date; amount: number; fee: number; kind: SaverKind; method: DepositMethod; agentId: string; customerId: string; customerName: string; customerCode: string; planLabel: string }
export type RedemptionRow = { ref: string; requestedAt: Date; decidedAt: Date | null; group: RedemptionGroup | 'other'; type: 'matured' | 'early'; kind: SaverKind; gross: number; fee: number; feeAgent: number; interest: number; paid: number; method: 'cash' | 'transfer'; agentId: string; customerName: string; customerCode: string; approvedBy: string }
export type AgentInfo = { id: string; code: string; name: string; joined: Date; location: string; commissionBalance: number; walletBalance: number }
export type SaverInfo = { id: string; code: string; name: string; kind: SaverKind; agentId: string; createdAt: Date; registrationFeeOwed: number }
export type PlanInfo = { id: string; customerId: string; cadence: string; label: string; balance: number; status: string; startDate: Date; maturityDate: Date; lastDeposit: DayKey | null; behindDays: number; behind: boolean }
export type LedgerSum = { agentId: string | null; party: 'agent' | 'platform'; source: string; amount: number }
export type WithdrawalRow = { agentId: string; amount: number; decidedAt: Date }
export type ReportRows = { range: Range; prev: Range; deposits: DepositRow[]; prevDeposits: DepositRow[]; redemptions: RedemptionRow[]; agents: AgentInfo[]; savers: SaverInfo[]; plans: PlanInfo[]; ledger: LedgerSum[]; prevLedger: LedgerSum[]; withdrawals: WithdrawalRow[]; registrationFees: { agentId: string; kind: SaverKind; amount: number }[]; funds: { start: FundsFigure; end: FundsFigure } }
export async function loadReportRows(db: PrismaClient, range: Range, agentId?: string, now?: Date): Promise<ReportRows>
export function buildDaily(rows: ReportRows): ReportModel
```
`behind`: daily plans — `behindDays >= 3` since last deposit (today's `agent-report.ts` rule); weekly/monthly cash plans — any `missed` period from `cashPeriods()` in `src/lib/cash-periods.ts`. `FundsFigure` comes from Task 6 (load calls it).

- [ ] **Step 1:** Tests `tests/reports-daily.test.ts` with a hand-built `ReportRows` fixture (2 agents, cash + online savers, one `agentPaid`, one `other` method, one fee): hero value = sum of deposit amounts; cash tile + online tile = hero; "How the money came in" total row = sum of its rows = hero; "By agent" rows sorted by total desc and total row = hero; agent-paid deposit counted under the customer's agent, online column; empty fixture → every table has `rows.length === 0` and `empty === 'No deposits on this day'`, change cell `—`; finding runs contain the total and the cash share. FAIL.
- [ ] **Step 2:** Implement `buildDaily` (blocks in the order of the artifact: tiles → cols[methods, where it went] → by agent → every deposit with `continues: true`). PASS.
- [ ] **Step 3:** Implement `loadReportRows`: one `findMany` each for deposits (range + prev range, `type in DEPOSIT_TYPES`, `status 'Done'`, select only listed fields + customer `{code,name,type}` + plan `{cadence,goal}`), redemptions (`requestedAt` or `decidedAt` in range), agents, customers, active plans, ledger `groupBy`, withdrawals, last-deposit `groupBy` per plan. With `agentId`, add `agentId` to every `where`. No test (covered by Task 10 smoke); verify by `npx tsc --noEmit -p . 2>&1 | grep reports/` empty.
- [ ] **Step 4:** Commit.

### Task 6: Funds held — snapshot + rebuild (`funds.ts`) and nightly job

**Interfaces — Produces:**
```ts
export type FundsTotals = { cash: number; online: number; total: number; byAgent: Map<string, { cash: number; online: number }> }
export type FundsFigure = FundsTotals & { source: 'snapshot' | 'rebuilt' | 'live' }
export type BalanceChange = { at: Date; agentId: string; kind: SaverKind; delta: number } // + deposit net of fee, − redemption balance taken out
export function rebuildFunds(now: FundsTotals, changesAfter: BalanceChange[]): FundsTotals
export async function fundsNow(db: PrismaClient): Promise<FundsTotals>          // Σ SavingsPlan.balance, status Active/Matured (confirm the set that still holds money)
export async function fundsAtEndOf(db: PrismaClient, day: DayKey, now: Date): Promise<FundsFigure> // snapshot row if any, else live if day is today, else rebuilt
export async function writeSnapshot(db: PrismaClient, now: Date): Promise<{ day: DayKey; total: number }> // for the WAT day that just ended: fundsNow minus changes since its end; upsert both tables
export async function checkDrift(db: PrismaClient, day: DayKey, now: Date): Promise<number> // |rebuilt − snapshot|
```
- [ ] **Step 1: Audit balance writers.** `grep -rn "balance: {" src | grep -i "increment\|decrement\|set"` on `savingsPlan`. List each in a comment in `funds.ts` with the row it leaves (Transaction ref / EarlyRedemption ref). Any writer with no row → a `KNOWN_GAPS` comment and a line in the hand-over.
- [ ] **Step 2:** Tests `tests/reports-funds.test.ts`: `rebuildFunds` with now `{cash:1000, online:500}` and changes after `[+200 cash, −100 online]` → `{cash:800, online:600, total:1400}`; per-agent map rebuilt the same way; no changes → unchanged; totals always `cash + online`. FAIL → implement → PASS.
- [ ] **Step 3:** In `src/app/api/cron/daily/route.ts`, after the interest loop, in its own `try`: `writeSnapshot(prisma, now)`; then `checkDrift` for that day; if > 1 → `logAudit({ action: 'funds_rebuild_drift', entity: 'report', entityId: day, details: \`₦${drift}\`, actorType: 'system', actorName: 'System' })`. Add both results to the cron JSON response.
- [ ] **Step 4:** In builders (Tasks 5, 7), any `FundsFigure` with `source === 'rebuilt'` prints `(rebuilt)` after the value and adds footnote `Rebuilt from transactions; no snapshot was saved for this date.`
- [ ] **Step 5:** Commit.

### Task 7: Period, redemption, agent and performance builders

**Interfaces — Consumes:** Task 5 types. **Produces:**
```ts
export function buildPeriod(rows: ReportRows): ReportModel       // title 'Weekly report' when range is Mon–Sun 7 days, 'Monthly report' for a calendar month, else 'Period report'
export function buildRedemption(rows: ReportRows): ReportModel
export function buildAgent(rows: ReportRows, agentId: string, rankAmongAll?: { rank: number; of: number; share: number }): ReportModel
export function buildPerformance(rows: ReportRows): ReportModel  // ranked table, then for each agent: pageBreak + buildAgent(...).blocks
export function rankAgents(rows: ReportRows): { agentId: string; collected: number; newSavers: number; savers: number; behind: number; daysWorked: number; commission: number }[] // sorted by collected desc, ties by newSavers desc then code asc
```
Content and order of blocks exactly as spec §§2–5 and the artifact. Daily bars: Sunday `pale`, max day `peak`. Interest added = Σ `interest` of redemptions paid in range (confirm in Task 3 audit that interest is paid at redemption, not credited to balance; if credited, read that source instead). "Behind" cell `tone: 'red'` at ≥ 30 in performance table.

- [ ] **Step 1:** Tests `tests/reports-builders.test.ts` on one shared fixture: period "Money in and out" cash + online = total per row, last row = deposits − fees + interest − redemptions; redemption matured + early = total, paid by cash + transfer = total, platform share + agents' share = fees; `rankAgents` order and ties; Σ performance `collected` = period deposits total = Σ daily totals over the same days (cross-report consistency); `buildAgent` for agent A only contains A's customers; title switching for 7-day Mon–Sun / calendar month / other; empty fixture renders with `—` changes. FAIL.
- [ ] **Step 2:** Implement the four builders. PASS. Commit.

### Task 8: PDF renderer (`pdf.ts`)

**Interfaces — Produces:** `export async function renderPdf(model: ReportModel, meta: RenderMeta): Promise<Buffer>`

- Font: check `src/assets/award/fonts/Poppins-*.ttf` for U+20A6 (`fc-query` or open with pdfkit and `font.layout('₦').glyphs[0].id !== 0`). If missing, add Inter Regular/SemiBold/Bold TTF (OFL) + `OFL.txt` under `src/assets/reports/fonts/`. Load by absolute path from `process.cwd()`.
- Logo: draw `public/brand/logo-mark.svg`'s paths with `doc.path(d)` scaled to 28pt wide; gradients as their end colours.
- `bufferPages: true`; footer drawn on every page at the end (`Generated by … · All times WAT · Amounts in naira` | `<reportNo> · Page X of Y`); top strip on every page; title block, finding and tiles on page 1 only.
- Tables: header row repeated after a page break; a row never split; `continues` tables may span pages; others move whole to the next page if they don't fit.

- [ ] **Step 1:** Tests `tests/reports-pdf.test.ts`: buffer starts with `%PDF-`; a model with one 2,000-row table renders > 1 page (count `/Type /Page` occurrences) in < 5 s; an empty model renders 1 page; text of the PDF (pdfkit with `compress: false` in test via an option `renderPdf(model, meta, { compress: false })`) contains `RPT-TEST-0001`, `Page 1 of`, and `₦`. FAIL → implement → PASS.
- [ ] **Step 2:** Write `scripts/report-sample.ts` that runs the five builders on the test fixture and writes PDFs to the scratchpad; open each and compare with the artifact (header, tile hierarchy, totals tint, footers). Fix visible gaps. Commit.

### Task 9: Excel renderer (`xlsx.ts`)

**Interfaces — Produces:** `export async function renderXlsx(model: ReportModel, meta: RenderMeta): Promise<Buffer>`

Sheet "Summary": title, period, scope, finding, report number, generated by/at, tiles as label/value rows. One sheet per `table` block (name = block title, ≤ 31 chars, deduped). Money cells numeric with format `"₦"#,##0.00;-"₦"#,##0.00`; header row bold, frozen; total row = `SUM()` formulas over money/int columns; column widths from content. Bars block → a sheet of day/value.

- [ ] **Step 1:** Tests `tests/reports-xlsx.test.ts`: read back with `exceljs`; sheet names include "Summary" and "By agent"; a money cell's `value` is a number; total row cell has `formula` starting `SUM(`; and its `result` equals the builder's total. FAIL → implement → PASS → commit.

### Task 10: API route (`request.ts`, `route.ts`) and retire the CSV

**Interfaces — Produces:**
```ts
export type ReportRequest = { kind: ReportKind; range: Range; agentId?: string; format: 'pdf' | 'xlsx' }
export function parseReportRequest(q: URLSearchParams): { ok: true; req: ReportRequest } | { ok: false; error: string }
export function newReportNo(now: Date): string                    // RPT-20261204-7K2Q
export function fileName(req: ReportRequest, reportNo: string): string // 'vochus-daily-deposit-2026-12-03-RPT-….pdf'
```
Route `GET /api/admin/business-reports`: `requirePermission('business-reports','view')` first; parse (400 with error); `kind 'agent'` requires `agent`; agent must exist (`findUnique` by `id`, 404); load → build → render; `logAudit` (details: kind, from, to, scope, format); respond with `Content-Type` `application/pdf` or `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="…"`, `Cache-Control: no-store`. `export const dynamic = 'force-dynamic'`, `export const runtime = 'nodejs'`.

- [ ] **Step 1:** Tests `tests/reports-request.test.ts`: missing kind → error; `kind=daily&from=2026-12-03` (no `to`) → range of one day; `to < from` → error; 400-day range → error; `kind=agent` without `agent` → error; `format` defaults to `pdf`; `newReportNo` matches `/^RPT-\d{8}-[A-Z0-9]{4}$/`; `fileName` has no spaces. FAIL → implement → PASS.
- [ ] **Step 2:** Implement the route. Delete `src/app/api/admin/reports/agents/route.ts`, and `agentReportCsv` / `csvField` / `AGENT_REPORT_COLUMNS` from `src/lib/agent-report.ts` if nothing else imports them (`grep -rn agent-report src tests`); update or delete `tests/agent-report.int.test.ts` accordingly.
- [ ] **Step 3:** Manual: dev server (`npx next dev --webpack -p 3000`, only if none running), signed in as super admin: each kind × pdf/xlsx downloads and opens; a staff user without the permission gets 403; `agent=nope` → 404; an `AuditLog` row `report_downloaded` exists per download. Commit.

### Task 11: Admin UI — Downloads tab and agent button

**Files:** `src/app/superadmin/reports/page.tsx`, `src/app/superadmin/reports/_components/report-downloads.tsx`, `src/app/superadmin/agents/[id]/page.tsx`, `src/app/superadmin/_components/AdminShell.tsx` (nav gate), `admin.css` only if a class is missing.

- Reports page: `Segmented` tabs **Downloads** (default) | **Problems reported** (existing content moved unchanged). Show Downloads only with `business-reports:view`; show Problems reported only with `reports:view`; nav item visible with either.
- Picker (one column, plain words): Report (5 options with a one-line description each) → Period (preset chips; "Pick dates" opens two `DatePicker`s; daily report takes one day) → Agents (All agents / one agent, searchable select; fixed for Single agent report) → **Download PDF** (primary) and **Download Excel**. Download via `fetch` → blob → object URL, so errors (400/403/404/500) show as a toast with the server's message; button shows "Preparing…" while waiting.
- Agent detail page: "Report" button → `/superadmin/reports?report=agent&agent=<id>`; picker reads these params.
- [ ] **Step 1:** Build it; `npx tsc --noEmit` shows no new errors in changed files.
- [ ] **Step 2:** Check at 360px and desktop (`ui-check-recipe` memory: throwaway worktree + seeded accounts), including the date picker open and an error toast. Commit.

### Task 12: Whole-branch checks

- [ ] Run all new unit tests: `NEXTAUTH_SECRET=test npx tsx --test tests/reports-*.test.ts tests/permissions-business-reports.test.ts` → all pass.
- [ ] `npx tsc --noEmit` — no new errors vs `main`.
- [ ] `/review-changes` (code + security + UX reviewers) once; fix what's real.
- [ ] Hand-over notes: migration needs the normal deploy (`migrate deploy`); first snapshot appears after the first nightly run; list any `KNOWN_GAPS` from Task 6.
