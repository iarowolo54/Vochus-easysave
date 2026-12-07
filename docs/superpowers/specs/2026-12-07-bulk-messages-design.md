# Bulk SMS and email — design

Date: 2026-12-07. Status: awaiting owner approval.

## Why

The office sends **promos** (like the 2026-12-07 referral promo, which needed a hand-written script) and **urgent notices**
(an outage, a changed office day) to groups of customers and agents. Today every such send needs the developer. The super
admin should be able to do it alone, and see what an SMS send will cost before pressing Send, because SMS is paid per page
and a single ₦ or emoji can triple the bill.

## Goals

- A new admin page, **Send SMS or email**, separate from Pop-up messages (different job: one-off, outbound, costs money,
  needs a history).
- Pick a group, write once, choose the channel per person, see the count and cost, confirm, send in the background.
- A history of every send: who got it, who failed, estimated cost, who sent it.

## Non-goals

- Recurring sends, drip campaigns (one-off scheduling *is* in — see Scheduling).
- Pictures or attachments (SMS can't carry them; pop-ups already do pictures).
- Replies / two-way SMS.
- Changing who gets the app's automatic messages (receipts, codes, weekly alerts) — untouched.

## Anti-goals (would make it a failure even if it works)

- A paid send going out by accident, or twice (double-click, two PM2 instances, a retry).
- A send that quietly costs several times what the admin was shown.
- An urgent notice stuck half-sent with no way to see it or finish it.
- A customer's code, OTP or password ever appearing in a bulk message.

## What the admin does

1. **Who.** Cash customers, online customers, agents — any mix. Narrow by: agent(s) (their customers), state / LGA,
   status (Active / Not active), "no savings in the last N days". Or search and tick people by hand. A live count shows
   as filters change.
2. **Channel.** Pre-selected from the existing rule, per person — cash customers: SMS; online customers: email if
   confirmed, else SMS; agents: SMS. The admin can override for the whole send: *Follow our usual rule* (default) ·
   *SMS to everyone* · *Email to everyone who has one* · *Both*. Full control is the owner's decision.
3. **Write.** One SMS text and/or one email (subject + body) depending on the channels in use. Optional placeholders:
   `{first name}`, `{referral code}` (customers only; a code is created for anyone without one, as the promo script does).
   Under the SMS box, live: characters · pages · and a warning naming any character that forces the 70-character mode
   (₦, emoji, curly quotes) with a one-tap fix (₦ → N, straight quotes, emoji removed).
4. **Confirm.** A summary: SMS people × pages ≈ ₦ cost; email people (free); skipped (no phone, no email, duplicate
   number) with reasons; the KudiSMS balance if it can be read, and a block if the balance can't cover it. A
   sample message as one real recipient would get it. Then **Send now** or **Schedule** (date + time, Lagos time).
5. **Progress and history.** The send appears in a list with live progress (sent / failed / waiting), and can be
   opened to see each recipient's result. Failed ones can be retried.

## Scheduling (added at the owner's request)

- Pick a date and time in Lagos time, at least 5 minutes ahead and at most 30 days ahead. Uses the app's in-page
  DatePicker (not the native date input) plus a time field.
- A scheduled send sits in the list as **Scheduled for Tue 9 Dec, 8:00 am** until it goes. Before then the admin can
  **edit** it (group, channel, text, time — going back through the confirm screen) or **cancel** it.
- The every-minute cron starts any send whose time has come; it is claimed with a conditional update so only one PM2
  instance starts it. Sends go out at most a minute or two after the chosen time.
- **The list is rebuilt when it sends** (my call): a group like "cash customers" means the cash customers on the day,
  so someone who joins between scheduling and sending is included and someone closed in between is not. Hand-picked
  people stay exactly as picked. The confirm screen says the count and cost are *today's estimate*; the record keeps
  both the estimate and the real figures.
- At send time the balance is checked again (if readable): if it can't cover the send, nothing goes out, the send is
  marked **Not sent — KudiSMS balance too low**, and the admin sees it at the top of the page. No partial send.
- Placeholders (`{first name}`, `{referral code}`) are filled at send time.
- Sends set for night hours (9 pm – 7 am Lagos) get a warning, not a block — urgent notices may need it.

## Cost

- **SMS price per page** is a setting the super admin keeps up to date (KudiSMS's rate). Cost = Σ pages per recipient ×
  price. Pages are computed per recipient because placeholders change length: GSM-7 160 chars (153 per page when split),
  Unicode 70 (67 per page when split); GSM extended characters count double.
- **KudiSMS balance:** shown if their API offers a balance call — confirm during build from the KudiSMS dashboard / docs.
  If not, the page works without it.
- **Email** is shown as free; the page warns when a send is larger than a daily limit set in the same settings (default
  left to the builder to choose with the owner's mail host in mind).
- The send record stores the estimated cost and page count for comparison with the KudiSMS statement.

## Approaches considered (for sending in the background)

1. **Queue table + background worker, resumed by the every-minute cron — chosen.** The send and one row per recipient
   are written at confirm time. A worker starts right away in the same server process; the existing every-minute cron
   (already used by bank alerts) also picks up any send left unfinished (server restart, PM2 reload). Each recipient row
   is claimed with a conditional update (`status: 'Waiting' → 'Sending'`) so two PM2 instances can never send the same
   message twice. Survives the admin closing the tab and server restarts.
2. **Send inside the request.** Simple, but a few hundred texts at ~0.3 s each times out the request, and a reload
   leaves it half done with no record. Rejected.
3. **Admin's browser drives batches** (page asks the server to send the next 20). Stops when the tab closes — bad for
   urgent notices. Rejected.

## Builder notes and calls (mine, correctable)

- Own permission screen `bulk-messages` (view = history, manage = send), in the Messages group next to Pop-up messages.
  Server checks role/permission on every route; audience is resolved on the server, never trusted from the client.
- For **Send now**, recipients and the exact text are fixed at confirm time (stored per row), so what was shown is what
  is sent. For **Schedule**, the filters and text are stored and the recipient rows are written when it starts.
- Double-send guard: confirm carries a one-time key; a second confirm with the same key returns the existing send.
- Every `sendSMS(` carries `// sms: bulk message chosen by the super admin` (tripwire test).
- Email uses the branded `renderEmail` layout; the email part goes to the **email-designer** subagent (standing rule).
- SQLite: write recipient status in small batches, not one transaction per send; keep the worker's writes short.
- Audit log: `bulk_message_sent` at confirm (who, group, counts, estimated cost) — actor is the admin.
- Not added to the in-app Notification catalogue (it isn't an account event); the notification tripwire is unaffected.
- Promo email and the customer's email-alerts switch: that switch covers sign-in and payment emails, so bulk email
  ignores it in v1. Flag to the owner if customers complain; an opt-out link is a follow-up.
- Phone numbers deduplicated within one send; KudiSMS errors stored per recipient ("No package attached" = bad number).
- 360px check of the page and dialogs before calling it done.

## Left to the builder

Exact table/field names, page layout within the existing admin.css patterns, batch size and pacing, the email daily
limit default.
