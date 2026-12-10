# International phone numbers — design

Date: 2026-12-10 · Status: approved approach (option 1), design awaiting approval

## Why

Nigerians living abroad want to save online, and Nigerian agents living abroad want to sign up, using the phone number
they actually have (UK, US, Canada…). Today every phone field accepts only an 11-digit Nigerian number starting with 0.

## Goals

- Agent sign-up (`/agent/onboard/[token]`) and online customer sign-up (`/customer/enroll`) get a country picker beside
  the phone field: flag + dialling code, searchable list of all countries, Nigeria the default, common diaspora
  countries pinned at the top (UK, US, Canada, Ireland, UAE, Germany, South Africa, Ghana).
- The same picker on the next-of-kin phone on both forms.
- Customer sign-in, customer forgot-password and customer unlock use the picker, so a foreign-number customer can get back in.
- Numbers are checked for the right length/shape for the chosen country, on screen and on the server.
- Foreign numbers never get a text message. Email is enough (owner's decision for this group).

## Non-goals

- Agent-created cash (offline) customers stay Nigerian-only — the agent's enrol form is unchanged.
- No international SMS, no WhatsApp.
- No change to admin screens beyond showing the stored number as-is (they display whatever string is stored).

## Anti-goals (failure even if it "works")

- Any existing Nigerian account stops matching at sign-in, duplicate check or lockout because its stored format changed.
- A foreign customer is charged an SMS, or a code is sent to a foreign number and silently lost with no email.
- Emoji flags (render as letters on some devices; UI rule says no emoji icons).

## Approaches considered

1. **Own picker + `libphonenumber-js` for validation + `country-flag-icons` SVG flags — chosen.** Matches the
   existing form styles, works at 360px, proper per-country validation, flags render the same everywhere.
2. `react-phone-number-input` — fastest, but its look clashes with the redesigned customer screens; restyling costs as
   much as building 1.
3. Hard-coded short country list with rough length rules — no dependency, but excludes anyone in an unlisted country
   and validates poorly.

## Storage format (the critical rule)

- **Nigerian numbers keep the current form:** `0` + 10 digits (e.g. `08091234567`). Nothing existing changes.
- **Every other country is stored as E.164:** `+` country code + national number, no spaces (e.g. `+447911123456`).
- One server function produces this canonical form; every place that stores or looks up a phone goes through it.
  `normalizePhone` in `src/lib/phone.ts` already folds `+234…`/`234…` to `0…`; it is extended (or a sibling
  `toStoredPhone(country, national)` added) so a Nigerian number typed through the picker as +234 still lands as `0…`.
- Lookups are exact-match today (`where: { phone }` in customer login, forgot-password, phone-available, agent
  login/unlock), so the client sends the canonical form and the server canonicalises again before querying.

## Pieces

**Shared (`src/lib/phone.ts`, client-safe):**
- `parsePhoneInput(countryIso, typed)` → `{ stored, error }` using `libphonenumber-js` (min metadata). For NG keep the
  current rule (11 digits starting 0, or 10 without the 0) and current wording; for others `isValidPhoneNumber`.
- `isNigerianPhone(stored)` → `stored.startsWith('0')` (true for every existing record).
- `splitStoredPhone(stored)` → `{ countryIso, national }` so a resumed draft / prefill re-opens with the right flag.

**Component (`src/components/ui/PhoneField.tsx`):** flag+code button opening a searchable sheet (full-height on
mobile, tap targets ≥44px, no hover reliance), pinned countries first, then A–Z; numeric keyboard for the national
part. Emits the stored-form string. Styled to match each form it sits in (customer `cu-` styles; agent onboard inline styles).

**Pages:** agent onboard (phone + NOK phone, review screen shows formatted number), customer enroll (phone + NOK,
`checkPhone`, draft save/restore), customer LoginForm (+ unlock redirect query), customer forgot-password, customer unlock.

**Server:**
- `api/agent/onboard/[token]` and `api/customer/enroll`: validate phone and NOK phone with `parsePhoneInput`,
  store the canonical form; reject invalid with 400.
- `api/customer/phone-available`: accept either form (drop the `/^0\d{10}$/` regex for the shared validator).
- `api/customer/auth/login`, `api/customer/forgot-password`, customer unlock, agent login (`src/lib/auth.ts`
  identifier) and `api/agent/unlock/request`: canonicalise before lookup. The agent sign-in field stays a plain
  "Agent ID or phone" text box; a foreign agent types `+44…` (or uses their Agent ID).
- `findIdentityConflict` already compares via `normalizePhone`; works unchanged once foreign numbers are canonical.

**Texts:** `sendSMS` (`src/lib/kudisms.ts`) returns `{ success: false, error: 'not-nigerian' }` without calling
KudiSMS when the recipient isn't Nigerian. The builder audits the SMS call sites that carry a **code** (customer
forgot-password, unlock, password code, redeem, plan reopen, agent unlock, admin password reset, bonus payout code)
and makes sure a foreign-number person gets it by email instead — every foreign online customer has a confirmed
email (sign-up verifies it) and every agent has the invite email. Non-code SMS (alerts, receipts) are simply skipped.

## Dependencies

`libphonenumber-js` (use the `/min` metadata build), `country-flag-icons` (import individual SVG flags or the
`/react/3x2` components; avoid bundling all flags eagerly into every page — load the list inside the picker sheet).

## Checks

- Unit tests (node:test via tsx) for `parsePhoneInput`/`splitStoredPhone`/`isNigerianPhone`, including: `0809…`,
  `809…`, `+234809…` all → `0809…`; `+44 7911 123456` → `+447911123456`; invalid UK length rejected.
- Unit test that `sendSMS` never calls fetch for a `+` number.
- `tests/sms-sites.test.ts` and notification tripwires still pass.
- `npx tsc --noEmit` no new errors. 360px check of both sign-up forms and sign-in, picker sheet open, keyboard up.

## Left to the builder

Exact picker visuals within each page's existing style; how the flag list is lazy-loaded; wording of the
"we'll email you instead" lines where a code screen previously said "we've texted you".
