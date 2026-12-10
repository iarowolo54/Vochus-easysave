# International Phone Numbers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Nigerians abroad (online customers and agents) sign up and sign in with a foreign phone number chosen through a flag + dialling-code picker.

**Architecture:** One client-safe phone module (`src/lib/phone.ts`) turns (country, typed digits) into a single stored form — `0XXXXXXXXXX` for Nigeria, E.164 `+CC…` for everyone else — and every route that stores or looks up a phone canonicalises through it. A `PhoneField` component renders the picker. `sendSMS` refuses non-Nigerian numbers in one place.

**Tech Stack:** Next 16 App Router, React client components, Prisma/SQLite, `libphonenumber-js` (`/min`), `country-flag-icons` (`/react/3x2`), tests with `node:test` via `npx tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-international-phone-design.md`

## Global Constraints

- Nigerian numbers are stored exactly as today: `0` + 10 digits. No migration, no rewrite of existing rows.
- Every non-Nigerian number is stored as E.164: `+` + country code + national number, no spaces.
- Foreign numbers never get an SMS. No new SMS sends anywhere (`tests/sms-sites.test.ts` must still pass).
- No emoji flags — SVG flags from `country-flag-icons` only.
- Pinned countries, in order: NG, GB, US, CA, IE, AE, DE, ZA, GH. Then all others A–Z by English name. Default NG.
- Picker works at 360px width, with the on-screen keyboard up; no hover reliance; tap targets ≥ 44px.
- Cash customers registered by agents (`/dashboard/enrol`, `api/otp/send`) stay Nigerian-only — do not touch them.
- No new `any`; no `@ts-ignore`. Run unit tests only (`*.test.ts`, never `*.int.test.ts` — they write to local dev.db).
- Stage only your own files; other sessions share this tree.

## Review Focus

1. A Nigerian who types `8091234567`, `08091234567` or `+2348091234567` (pasted) — all must store/look up as `08091234567`, or they can't sign in to an existing account. → Task 1 tests.
2. A foreign customer whose sign-in sends `+447911123456` while the DB has `+447911123456` — exact-match lookups must use the same canonical form, including the lockout/throttle keys. → Task 3 test on `canonicalPhone`.
3. A resumed sign-up draft (customer localStorage, agent `AgentInvite.draft`) saved with a `+44…` number must re-open with the UK flag and the national digits, not NG with garbage. → Task 1 `splitStoredPhone` tests.
4. Next-of-kin number equals own number in different spellings (`+234809…` vs `0809…`) — the "must be different" rule compares canonical forms. → Task 3.
5. An SMS-only code path reached by a foreign number (e.g. recovery with no confirmed email) — `sendSMS` must not call KudiSMS and must return a failure the route already handles. → Task 2 test.

---

### Task 1: Phone module + dependencies

**Files:**
- Modify: `package.json` (add `libphonenumber-js`, `country-flag-icons`)
- Modify: `src/lib/phone.ts`
- Create: `src/lib/phone-countries.ts`
- Test: `tests/phone.test.ts`

**Interfaces:**
- Produces (in `src/lib/phone.ts`, client-safe — no server imports):
  - `normalizePhone(raw: string): string` — unchanged behaviour for existing inputs (keep it; five callers use it).
  - `type CountryIso = string` (ISO-3166 alpha-2, upper case)
  - `parsePhoneInput(country: CountryIso, typed: string): { stored: string; error: string }` — `stored` is `''` when `error` is set.
  - `canonicalPhone(raw: string): string | null` — any accepted spelling (stored form, `+CC…`, NG local) → stored form; `null` if invalid.
  - `isNigerianPhone(stored: string): boolean` — `true` iff it matches `/^0\d{10}$/`.
  - `splitStoredPhone(stored: string): { country: CountryIso; national: string }` — `''` → `{ country: 'NG', national: '' }`.
  - `formatPhoneForDisplay(stored: string): string` — NG unchanged (`08091234567`); others international format (`+44 7911 123456`).
- Produces (in `src/lib/phone-countries.ts`): `PINNED_COUNTRIES: CountryIso[]` (the pinned order above), `allCountries(): { iso: CountryIso; name: string; dial: string }[]` — pinned first, rest A–Z; names via `Intl.DisplayNames(['en'], { type: 'region' })`, dial codes via `getCountryCallingCode` from `libphonenumber-js/min`.

- [ ] **Step 0:** Record the type-error baseline: `npx tsc --noEmit 2>&1 | grep -c "error TS"` — note the number for Task 7.

- [ ] **Step 1:** `npm install libphonenumber-js country-flag-icons` — confirm both land in `dependencies`.

- [ ] **Step 2: Write the failing tests** in `tests/phone.test.ts`:

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePhoneInput, canonicalPhone, isNigerianPhone, splitStoredPhone, formatPhoneForDisplay, normalizePhone } from '../src/lib/phone'
import { allCountries, PINNED_COUNTRIES } from '../src/lib/phone-countries'

test('Nigerian spellings all store as 0 + 10 digits', () => {
  for (const t of ['08091234567', '8091234567', '+2348091234567', '0809 123 4567'])
    assert.deepEqual(parsePhoneInput('NG', t), { stored: '08091234567', error: '' })
})
test('Nigerian wrong length keeps today\'s wording', () => {
  assert.equal(parsePhoneInput('NG', '080912').error, 'Phone numbers have 11 digits, like 08012345678.')
})
test('UK mobile stores as E.164', () => {
  assert.deepEqual(parsePhoneInput('GB', '07911 123456'), { stored: '+447911123456', error: '' })
  assert.deepEqual(parsePhoneInput('GB', '7911123456'), { stored: '+447911123456', error: '' })
})
test('invalid foreign number is refused', () => {
  assert.equal(parsePhoneInput('GB', '79111').stored, '')
  assert.notEqual(parsePhoneInput('GB', '79111').error, '')
})
test('empty input asks for a number', () => {
  assert.equal(parsePhoneInput('US', '').error, 'Enter your phone number.')
})
test('canonicalPhone accepts every stored spelling', () => {
  assert.equal(canonicalPhone('08091234567'), '08091234567')
  assert.equal(canonicalPhone('+2348091234567'), '08091234567')
  assert.equal(canonicalPhone('+44 7911 123456'), '+447911123456')
  assert.equal(canonicalPhone('12345'), null)
})
test('isNigerianPhone', () => {
  assert.equal(isNigerianPhone('08091234567'), true)
  assert.equal(isNigerianPhone('+447911123456'), false)
})
test('splitStoredPhone restores the country', () => {
  assert.deepEqual(splitStoredPhone('+447911123456'), { country: 'GB', national: '7911123456' })
  assert.deepEqual(splitStoredPhone('08091234567'), { country: 'NG', national: '08091234567' })
  assert.deepEqual(splitStoredPhone(''), { country: 'NG', national: '' })
})
test('display format', () => {
  assert.equal(formatPhoneForDisplay('08091234567'), '08091234567')
  assert.equal(formatPhoneForDisplay('+447911123456'), '+44 7911 123456')
})
test('normalizePhone unchanged', () => {
  assert.equal(normalizePhone('+2348091234567'), '08091234567')
})
test('country list: pinned first, NG first, every entry has a dial code', () => {
  const list = allCountries()
  assert.deepEqual(list.slice(0, PINNED_COUNTRIES.length).map(c => c.iso), ['NG', 'GB', 'US', 'CA', 'IE', 'AE', 'DE', 'ZA', 'GH'])
  assert.ok(list.length > 200)
  assert.ok(list.every(c => /^\d+$/.test(c.dial) && c.name))
})
```

- [ ] **Step 3:** Run `npx tsx --test tests/phone.test.ts` — expected FAIL (exports missing).

- [ ] **Step 4:** Implement the functions above in `src/lib/phone.ts` and `src/lib/phone-countries.ts`. Import from `libphonenumber-js/min` only. NG path: strip non-digits (keep a leading `+`), fold via `normalizePhone`, prepend `0` to a bare 10-digit number, then require `/^0\d{10}$/`. Non-NG path: `parsePhoneNumberFromString(typed, country)`, require `isValid()`, store `.number`. Non-NG error text: `'That number doesn’t look right for this country.'`. `canonicalPhone`: if it starts with `+` parse without a default country (NG result → `0…` form), else treat as NG.

- [ ] **Step 5:** `npx tsx --test tests/phone.test.ts` — expected PASS.

- [ ] **Step 6: Commit** `git add package.json package-lock.json src/lib/phone.ts src/lib/phone-countries.ts tests/phone.test.ts && git commit -m "feat(phone): parse and store international numbers; country list"`

### Task 2: No SMS to foreign numbers

**Files:**
- Modify: `src/lib/kudisms.ts`
- Test: `tests/kudisms-foreign.test.ts`

**Interfaces:**
- Consumes: `isNigerianPhone` from Task 1.
- Produces: `sendSMS(to, body)` returns `{ success: false, error: 'Text messages only go to Nigerian numbers' }` for any `to` that isn't a Nigerian stored number, before the dev-mode short-circuit and without calling `fetch`. Accepts `0…` and `+234…`/`234…` (fold with `normalizePhone` first).

- [ ] **Step 1: Failing test** — stub `globalThis.fetch` to record calls; set `process.env.NODE_ENV` irrelevant:

```ts
test('a foreign number is refused without contacting the gateway', async () => {
  const r = await sendSMS('+447911123456', 'hi')
  assert.equal(r.success, false)
  assert.equal(calls, 0)
})
test('a Nigerian number still goes through (dev mode short-circuits)', async () => {
  assert.equal((await sendSMS('08091234567', 'hi')).success, true)
})
```

- [ ] **Step 2:** Run `npx tsx --test tests/kudisms-foreign.test.ts` — FAIL on the first test.
- [ ] **Step 3:** Add the guard at the top of `sendSMS`.
- [ ] **Step 4:** Run it plus `npx tsx --test tests/sms-sites.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(sms): never text a non-Nigerian number`

### Task 3: Server — store and look up the canonical form

**Files:**
- Modify: `src/app/api/customer/enroll/route.ts` (lines ~83 regex, ~92 NOK compare, ~44, ~182, ~227, ~252, ~274)
- Modify: `src/app/api/agent/onboard/[token]/route.ts` (lines ~34–77)
- Modify: `src/app/api/customer/phone-available/route.ts`
- Modify: `src/app/api/customer/auth/login/route.ts`, `src/app/api/customer/forgot-password/route.ts`, `src/app/api/customer/auth/unlock/request/route.ts`, `src/app/api/customer/auth/unlock/verify/route.ts`
- Modify: `src/lib/auth.ts` (agent identifier lookup ~line 69–78), `src/app/api/agent/unlock/request/route.ts` (~line 27–37)
- Test: `tests/phone.test.ts` (extend)

**Interfaces:**
- Consumes: `canonicalPhone` from Task 1.
- Rule for every route: `const phone = canonicalPhone(String(body.phone ?? ''))`. Sign-up routes return 400 `'Enter a valid phone number.'` (own) / `'Enter a valid phone number for your next of kin.'` (NOK) when `null`; then use the canonical value everywhere below (identity conflict, store, referral, resume, throttle keys). Sign-in / reset / unlock routes: when `null`, behave exactly as "no such account" today (same status, same message, same timing path — don't reveal format).
- Agent login (`src/lib/auth.ts`): keep the Agent ID branches; replace `{ phone: id }` with `{ phone: canonicalPhone(identifier.trim()) ?? identifier.trim() }`. Same in agent unlock request.
- NOK "must be different" compares canonical forms.
- `phone-available`: drop `/^0\d{10}$/`; 400 `'Enter a valid phone number.'` when `canonicalPhone` is `null`.

- [ ] **Step 1: Failing test** (pure, in `tests/phone.test.ts`): `assert.equal(canonicalPhone('+234 809 123 4567'), canonicalPhone('08091234567'))` and `assert.notEqual(canonicalPhone('+447911123456'), canonicalPhone('07911123456'))` (the second is a Nigerian-shaped number and must stay Nigerian).
- [ ] **Step 2:** Run — the second may already pass; the first should pass after Task 1. If both pass, proceed (they pin the Review Focus #2/#4 rule).
- [ ] **Step 3:** Apply the rule to each file listed. Search for any other `where: { phone` in `src/app/api/customer/**` and `src/app/api/agent/**` touched by sign-in/unlock and apply the same.
- [ ] **Step 4:** `npx tsx --test tests/phone.test.ts tests/agent-onboard-draft.test.ts tests/agent-unlock-channel.test.ts` — PASS. `npx tsc --noEmit 2>&1 | grep -E "phone|enroll|onboard|auth/login|unlock|forgot-password|phone-available"` — no new errors in these files.
- [ ] **Step 5: Commit** `feat(phone): sign-up and sign-in routes store and match the canonical number`

### Task 4: `PhoneField` picker component

**Files:**
- Create: `src/components/ui/PhoneField.tsx`
- Modify: `src/app/globals.css` (append a `.phone-field` block only — no edits to existing rules)

**Interfaces:**
- Consumes: `parsePhoneInput`, `splitStoredPhone` (Task 1), `allCountries`, `PINNED_COUNTRIES` (Task 1).
- Produces:

```ts
export type PhoneFieldProps = {
  id: string
  value: string                    // stored form ('' allowed)
  onChange: (stored: string, error: string) => void   // fires on every keystroke and country change
  onBlur?: () => void
  inputClassName?: string          // lets each page keep its own input look
  inputStyle?: React.CSSProperties // agent onboard uses inline styles
  placeholder?: string             // default: NG '0809 123 4567'; others: example from libphonenumber `getExampleNumber` is NOT used (keeps /min small) — use 'Phone number'
  ariaInvalid?: boolean
  autoFocus?: boolean
}
```

Behaviour: a `<button type="button">` showing the flag SVG (`country-flag-icons/react/3x2`, loaded with `next/dynamic` or a lazy `import()` inside the sheet so the full flag set is not in the page's first bundle; the selected country's flag may be a single static import map built lazily) + `+dial`, then an `<input type="tel" inputMode="tel">` for the national digits. Internal state: `country`, `national`, initialised from `splitStoredPhone(value)` and re-synced when `value` changes from outside (draft restore). Tapping the button opens a full-screen sheet (`position: fixed; inset: 0; height: 100dvh`) with a search box (matches name, ISO or dial code) and the list: pinned group, divider, the rest. Each row ≥ 44px. Esc and a Close button dismiss it; focus returns to the number input. Every change calls `onChange(...parsePhoneInput(country, national))` — pass `stored` and `error`.

- [ ] **Step 1:** Build the component and CSS.
- [ ] **Step 2:** `npx tsc --noEmit 2>&1 | grep PhoneField` — no errors.
- [ ] **Step 3: Commit** `feat(ui): PhoneField with country picker`

(Visual check happens in Task 7 once it's on real pages.)

### Task 5: Customer sign-up uses the picker

**Files:**
- Modify: `src/app/customer/enroll/page.tsx` (phone ~line 760–764, NOK ~841–843, `phoneError` ~329–347, `checkPhone` ~197–210, review/recap ~704 and ~1044)

**Interfaces:**
- Consumes: `PhoneField` (Task 4), `formatPhoneForDisplay` (Task 1).
- State `phone` / `nokPhone` now hold the **stored** form. Add `phoneErr` / `nokPhoneErr` state set from `onChange`. `phoneError(v, who)` becomes: empty → `Enter ${who} phone number`; else the error from `PhoneField`. `nokp` keeps `'Use a different number from your own'` when stored forms are equal. `checkPhone` sends the stored form. Recap lines show `formatPhoneForDisplay(phone)`. Draft save/restore needs no change (stored form round-trips through `splitStoredPhone`).

- [ ] **Step 1:** Swap both inputs for `PhoneField` (keep `id="ph"` / `id="nokp"`, the `Field` wrapper, `v('ph')` touch/blur wiring, and the "Sign in instead" note).
- [ ] **Step 2:** `npx tsc --noEmit 2>&1 | grep customer/enroll` — no new errors.
- [ ] **Step 3: Commit** `feat(customer-enroll): international phone numbers`

### Task 6: Agent sign-up uses the picker

**Files:**
- Modify: `src/app/agent/onboard/[token]/page.tsx` (phone ~430, NOK ~450, required check ~134, review ~533)

**Interfaces:**
- Consumes: `PhoneField` (Task 4) with `inputStyle={inp}`, `formatPhoneForDisplay`.
- `form.phone` / `form.nokPhone` hold the stored form; block Continue at ~134 when either field's error is non-empty (message: the field's error), and when stored forms are equal (`'Use a different number from your own for your next of kin.'`). Review shows `formatPhoneForDisplay(form.phone)`. `AgentInvite.draft` already stores the string — no change to `src/lib/agent-onboard-draft.ts`.

- [ ] **Step 1:** Swap both inputs; add the checks.
- [ ] **Step 2:** `npx tsc --noEmit 2>&1 | grep agent/onboard` — no new errors.
- [ ] **Step 3: Commit** `feat(agent-onboard): international phone numbers`

### Task 7: Customer sign-in, forgot-password, unlock + full check

**Files:**
- Modify: `src/app/customer/login/LoginForm.tsx` (~13, 80, 89, 94, 101–111)
- Modify: `src/app/customer/forgot-password/page.tsx`, `src/app/customer/unlock/page.tsx`

**Interfaces:**
- Consumes: `PhoneField`, `parsePhoneInput` (Task 1).
- LoginForm: `phone` holds the stored form; validation uses the `PhoneField` error instead of `phoneError` from `src/lib/http.ts` (leave `http.ts` as is — other screens use it). The unlock redirect `?phone=` carries the stored form; unlock page initialises `PhoneField` from it. Keep `id="login-phone"`. Biometric/`creds.identifier` path unchanged (it replays what was stored).
- Forgot-password: same swap.

- [ ] **Step 1:** Swap the three screens.
- [ ] **Step 2:** `npx tsx --test tests/phone.test.ts tests/kudisms-foreign.test.ts tests/sms-sites.test.ts tests/notification-coverage.test.ts` — PASS.
- [ ] **Step 3:** `npx tsc --noEmit` once — error count no higher than the baseline from Task 1 Step 0.
- [ ] **Step 4: Browser check at 360px** (follow the UI check recipe: throwaway worktree, seeded data, dev server on its own port, check `lsof -nP -iTCP:3000 -sTCP:LISTEN` first). Verify: customer enrol with a GB number end to end; picker sheet open with keyboard up; search "united"; agent onboard with a GB number and a NG next of kin; sign in with the GB number; sign in with an existing NG `080…` account still works; forgot-password with the GB number sends by email.
- [ ] **Step 5: Commit** `feat(customer-auth): sign in and recover with an international number`. Stop the dev server.
