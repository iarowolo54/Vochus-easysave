# Customer referral link — design (approved 2026-12-07)

Changes the referral bonus (2026-12-05 design, live since 2026-12-06) for online customers.

## Intent
Online customers bring friends in without the agent typing anything: they share one link, the friend fills in their own
details on their phone and joins as an online saver under the customer's agent. Cash friends still go through the agent.

## Decisions (owner, via the developer)
- **One link per customer, usable by anyone, any number of times** (not single-use). Fake sign-ups earn nothing: the
  bonus is paid only on the friend's first saving.
- **The agent's "Online saver" option is removed** (and the agent-emailed sign-up link with it). The agent's code box
  registers cash savers only, and accepts any of the agent's customers' codes (online or cash). An online customer who
  wants to bring a cash saver connects them to the agent and gives the agent their code.
- **The link follows the customer's current agent.** A friend joins whichever agent the customer has at the moment the
  friend signs up. Friends who joined before a move stay with the old agent.
- Cash customers get no link (they don't use the app).
- The 48-hour single-use rule goes with the agent-emailed links; links already sent keep working until they run out.

## Design
1. Online customer's referral page: "Share code" → "Share link". Message: "Join me on Vochus Easy Save. Sign up here:
   <link>". The code stays shown (for giving to the agent). Link: `/customer/enroll?r=<CODE>`.
2. Sign-up page with `r`: shows "Invited by Ada O."; the friend fills in everything; joins as an online saver under the
   referrer's current agent; no office approval (as online sign-ups today).
3. The link stops working — "This link is no longer active. Ask the person who sent it for a new one, or contact
   Vochus." — when the code is unknown, the referrer isn't an online customer, isn't Active, or their agent isn't Active.
4. Existing-account checks as today. The referrer can't sign up with their own phone number or email.
5. Bonus unchanged (online amount on the friend's first saving).

## Approaches considered
- **Chosen:** the existing self sign-up page with the referral code in the link; the agent is read from the referrer at
  sign-up. Can't be edited to point at another agent, because the agent never comes from the link.
- A stored link per customer (or per customer + agent): only needed if the link had to remember the agent at sharing
  time — the owner ruled the opposite.
- A separate sign-up page: two copies of the same form.

## Left to the builder
Wording on the agent's registration screen once the chooser is gone; whether the referral-invite email module is
deleted (it has no other sender).
