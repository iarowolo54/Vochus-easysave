# Spin & Win — design

Date: 2026-12-12. Source: client demo `vochus_spin_and_win_demo.html` (in the user's Downloads), and the conversation with the user.

## Why

A way to get **people who have never used Vochus** to sign up. The hook is "you've already won — sign up to claim it." Success = new online customers who signed up through a spin claim.

## What it is

- A **public page** (no login) with a prize wheel. One spin per person.
- A spin can land on a **cash prize**, **no prize**, or **try again** (another spin straight away), as in the demo.
- A win is paid out of a **prize pool** that super admin funds.
- To claim, the winner enters their email, then **signs up through the normal online sign-up**. When the account is created, the prize goes into their **bonus balance** and they can **withdraw it straight away** (user's decision) through the existing Bonus withdrawals flow (staff pay by hand).
- Super admin configures the wheel (slices, prize amounts, chances), the pool, the house agent and an on/off switch.

## Goals / non-goals / anti-goals

- Goals: the client's flow from the demo; safe with real money; configurable from super admin; works at 360px in the mobile WebViews.
- Non-goals: existing customers spinning; cash (offline) customers; agent-shared spin links; moving the prize into savings (the bonus balance can't do that today and stays that way).
- Anti-goals: the browser choosing the prize; the pool paying out more than it holds; one person claiming twice; a prize landing on an account that already existed.

## Approaches considered

1. **Server spins, prize held until sign-up — CHOSEN.** The server picks the result from admin-set chances; a win is held out of the pool; the claim link leads to sign-up; the held prize is credited when the account is created; unused holds expire back to the pool. Safe and keeps the client's hook.
2. Sign up first, then spin. Simplest and hardest to abuse, but loses the "you've already won" hook that drives sign-ups.
3. Spin in the browser like the demo. Anyone could edit the page to win the top prize. Not safe for real money.

## Decided by the user

- Prize can be withdrawn **straight away** after sign-up (no minimum saving first).
- Spin sign-ups join the **house agent AGT-00005** (super-admin setting, defaults to AGT-00005).
- Winners sign up **without a savings plan**: full required details, no plan step.
- Approach 1.

## Design

### Data

- `SpinSlice` — the wheel, edited in super admin: `label` (text on the wheel, ≤18 chars), `kind` (`prize` | `none` | `again`), `amount` (₦, prize only), `chance` (whole-number weight; shown as a % of the total), `color`, `position`, `active`.
- `SpinPlay` — one row per spin: random public `token` (crypto), `sliceId`, label + amount copied at spin time, `kind`, `status` (`Lost` | `Again` | `Won` | `Held` | `Claimed` | `Expired`), `email` (set when they ask for the claim link), `heldUntil`, `customerId` (set on claim), hashed device id + IP for limits, timestamps.
- Pool: `PlatformWallet` row of type `spin_pool`. Every pool movement (top-up, take-out, hold, release, payout) is an `AuditLog` entry with amount and balance after.
- Settings in `PlatformSetting`: `spin.enabled` (ships **off**), `spin.houseAgentId` (default AGT-00005), `spin.holdHours` (default 48).

### Spin (public)

- Page at `/spin` on the app domain, styled like the rest of the app (no emoji icons). The marketing site and ads link to it.
- `POST /api/spin` picks a slice on the server with `crypto` randomness, weighted by `chance`, **leaving out any prize slice bigger than the pool's free balance**. If no prize slice fits, or the switch is off, the page says Spin & Win is closed.
- One spin per device: an httpOnly cookie holds the play token. "Try again" lets that same token spin once more. A per-IP limit (generous, because Nigerian mobile networks share IPs) stops scripted spinning.
- The wheel animation lands on the slice the server returned.

### Claim

- On a win, the winner types their email. The server rejects an email that already belongs to any account ("Spin & Win is for new users"). It then holds the prize: in one transaction, a conditional decrement of the pool (`balance >= amount`) sets the play to `Held` with `heldUntil` = now + 48 h. One held/claimed play per email.
- The claim link `/customer/enroll?spin=<token>&aid=AGT-xxxxx` is shown on screen and also emailed to that address, so they can come back to it. New email → built by the email-designer subagent.
- Sign-up is the **existing online sign-up with no savings plan** (user's decision): the winner fills in every detail the registration rules require (photo, sex, date of birth, state/LGA or town abroad, address, email code), but the plan step is skipped. The email field is pre-filled and locked to the claim email, and the agent is the house agent. After sign-up they land on their dashboard with the prize in their bonus balance and start a plan whenever they like. The builder must check every customer screen and the agent's customer list cope with an online customer who has never had a plan. The existing unique phone + email check across all account tables is what makes "new users only" real.
- On account creation, inside the sign-up transaction: conditional update of the play from `Held` (not expired, same email) to `Claimed`, then credit `Customer.walletBalance` with a `CustomerWalletEntry` of type `spin_prize`, `notify(...)` a new `spinPrize` notification, and `logAudit`. If the hold expired before sign-up finished, the account is still created and the page says the prize ran out of time.
- The nightly cron releases expired holds back to the pool (status `Expired`, audited).

### Super admin — Rewards → Spin & Win

- On/off switch, house agent, hold hours.
- Pool: balance, held, free to win; **Add to pool / Take out** (take out can't go below what's held), with a note. Audited.
- Wheel editor: rows of label, kind, amount, chance, colour; add/remove/reorder (2–12 slices); a live preview of the wheel and each slice's % chance. Changes apply to the next spin, never to held prizes.
- Plays list: date, result, email, status, customer (when claimed). Totals: spins, wins, claimed, paid out.
- Role check `superadmin` on every route.

### Customer side

- The prize shows in the bonus balance like a referral bonus, and the existing withdraw-to-bank flow pays it. Transaction history line: "Spin & Win prize".

## Calls I made (check these)

- The pool is a **budget figure** the office funds and tracks in the app, not a separate bank account. Real money still leaves through staff paying bonus withdrawals by hand.
- The prize is held when the winner **enters their email**, not at spin time, so people spinning and leaving don't tie up the pool. 48 h hold.
- Claim email is locked at sign-up (stops claim links being passed around).
- Labels and amounts are separate fields: the wheel shows the label, the money paid is the amount.

## Left to the builder

- Exact IP limit numbers, cookie lifetime, animation details, admin layout within the existing Rewards page, sweep wiring for the new notification kind, test coverage (pure weighted-pick and pool-hold logic as unit tests).
