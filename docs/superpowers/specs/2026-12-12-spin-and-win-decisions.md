# Spin & Win — decisions taken while building (overnight, 2026-12-12)

The user asked me to finish the feature overnight, take the decisions needed, fit them to this business, and record them.
Design: `2026-12-12-spin-and-win-design.md`. Plan: `docs/superpowers/plans/2026-12-12-spin-and-win.md`.

## Decided by the user (before going to bed)

- A winner can withdraw the prize **straight away** after sign-up (no minimum saving first).
- Winners join the house agent **AGT-00005** (super-admin setting).
- Server-side spin; the prize is held until sign-up (approach 1).
- Winners sign up with all the required details but **no savings plan**.

## Decided by me, and why

**Money and the pool**
1. **The pool is a budget figure, not a bank account.** The office tops it up in super admin; the real money still leaves when staff pay a bonus withdrawal by hand, exactly as for referral bonuses. No new payout path, nothing new for staff to learn.
2. **A prize is taken out of the pool when the winner enters their email, not when they spin.** People who spin and walk away don't tie up money. Once held, the prize is guaranteed: a real winner is never told "sorry, gone" after doing the whole sign-up.
3. **Holds last 48 hours** (changeable 1–168). Unclaimed holds go back to the pool in the nightly run, each one audited.
4. **A prize bigger than the free pool can't come up.** If no prize fits, the wheel closes itself ("Spin & Win is closed right now"). Super admin can't turn it on without a saved wheel and enough pool for at least one prize.
5. **Top prize ₦100,000, whole naira** (same cap as the referral bonus).
6. **Prizes are paid into the existing bonus balance** (`Customer.walletBalance`, entry type `spin_prize`), so the existing Bonus withdrawals screen pays them and business reports already count them as bonus owed. A winner's balance is titled "Bonus balance" (not "Referral bonus") once a prize is in it.

**The wheel**
7. **Starter wheel = the client's demo slices with sensible chances**: ₦2,000 30, ₦5,000 12, ₦10,000 4, ₦20,000 1, No prize 25, Better luck 15, Try again 13. About **₦1,800 paid per spin** on average if every win is claimed (the admin page shows this figure live as they edit). I renamed the demo's "NULL" and "0,0000" slices to "No prize" and "Better luck" — plain words. The admin must review and save it; nothing is live until then.
8. **Chances are weights** (0–1000), shown to the admin as %; never sent to the public page.
9. **"Try again" gives up to 3 spins in all**; on the last spin it can't come up.
10. **Editing the wheel never changes a prize already won** (each play keeps its own copy of label and amount).

**Who can play and claim (abuse limits)**
11. **One spin per device** (an httpOnly cookie, 30 days) plus **20 spins per network per hour**. Generous per network because Nigerian mobile networks put many people behind one address.
12. **The real "new users only" rule is the existing sign-up rule**: every account needs its own confirmed email and its own phone number, across all account types. An email that already has an account is refused at the claim step ("Spin & Win is for new users").
13. **Only a *claimed* prize uses up an email.** An unconfirmed hold can't lock someone else's address out (security review finding).
14. **Holds limited to 5 per network and 3 per email per day**, counting only holds that succeeded, so nobody can burn another person's limit. This also stops the claim email being sent to one address over and over. (Known small gap, accepted: two simultaneous requests could each pass the limit; each still needs its own winning spin.)
15. **The claim link only works with the email it was held for** (the email field is locked at sign-up), so links can't be passed around or sold.
16. **A link that ran out still lets them open an account**, just without the prize; the finish screen says so plainly.
17. **The wheel closes while the house agent isn't active**, so a winner is never stuck at the last sign-up step.

**Screens and wording**
18. Public page at **`/spin`** on the app domain, in the app's own green branding (the client's demo was red). The marketing site or ads link to it. The app banner there offers the *customer* app.
19. **Result shown in a card under the wheel, not a pop-up** — easier at 360px and with the keyboard open.
20. **Claim email** written by the email-designer: "Claim your ₦X Spin & Win prize", one button "Sign up and claim", deadline in **Nigeria time (labelled)**, since customers can now live abroad.
21. **In-app notification** "Your Spin & Win prize of ₦X is in", opening the bonus page; added to the nightly safety net.
22. **Admin lives in Rewards → Spin & Win**, under the existing Rewards permission (view / manage).

**Anti-cheat (owner asked 12 Dec: one prize per bank account; flag and block cheating devices)**
23. **One Spin & Win prize per bank account.** A winner can't send bonus money to a bank account that another Spin & Win winner has already used (pending or paid). Checked when they ask (inside the transaction) and again when staff mark it paid. The same winner can use their own account as often as they like. Referral-only customers aren't affected.
24. **A device is recognised by two things, stored only as hashes:** a random id kept in the browser's storage, and a fingerprint of the phone joined to its network (first part of the IP). Joining the fingerprint to the network stops two identical cheap phones in different places looking like one device. **The fingerprint only counts for 24 hours** (to spot a repeat and to keep a block on it): identical phones on one mobile network can share a fingerprint, so a cheater must never shut out everyone with the same phone for long. It still catches the usual trick (spin, then open a private window). A block on the stored browser id has no time limit.
25. **Blocked automatically (no staff action needed) when a device:** spins again without its spin cookie (cleared the browser or opened a private window); has 3 claims refused for emails that already have an account or a prize; or its winner tries a bank account another winner used.
26. **A blocked device can't spin or hold a prize**, and sees "This device can't spin" with a contact-support line. **A prize already held stays claimable** (the money rules still protect it) so a wrong block never takes away a real winner's prize.
27. **Staff can unblock** in Rewards → Spin & Win → Blocked devices (audited). Unblocking gives one more chance; cheating again blocks it again.
28. **Spin cookie now lasts a year** (was 30 days), so an honest returning visitor isn't mistaken for a cheat.
29. **Limits, stated honestly:** a determined person with several phones, emails, phone numbers and bank accounts can still win more than once; a script can fake the device details. The blocks stop the everyday cheats; the money is protected by new-account, verified-email, one-prize-per-email and one-prize-per-bank-account rules plus staff approving every withdrawal.

## Not done / for the owner

- **Not merged into main and not deployed.** It needs three migrations (`spin_and_win`, `spin_device_blocks`, `spin_block_both_keys`), which `deploy.sh` applies with `migrate deploy`. It ships **off**.
- **Before switching it on:** in super admin, review and save the wheel, add money to the pool, check AGT-00005 is right, then turn it on.
- **First real claim email not seen in an inbox yet.**
- SMS: none added (winners are online customers, reached by email).

## Online customers (2026-12-13, approved by the owner)

30. Signed-in **online** customers can spin with no sign-up. A win comes out of the pool and goes into their bonus balance at once (no hold). Cash savers can't spin: an agent registered them.
31. One spin per account ever (SpinPlay.customerId is unique). Anyone who joined through Spin & Win has already had theirs.
32. One spin per phone, also when signed in. A second account on the same phone is **refused, not blocked** ("This phone has already been used"), because signing into another account isn't cheating the way clearing the browser is. Couples sharing a phone get one spin between them (agreed).
33. A visitor who won before signing in can sign in and add the prize from Home ("Add your ₦X prize") or the spin page. Until they do, a new spin is refused on that account.
34. Same wheel, pool, on/off switch and one-prize-per-bank-account rule. Entry points: a Home card for online customers (shown only while the wheel is open or a prize is waiting) and /spin itself, which recognises a signed-in customer.
