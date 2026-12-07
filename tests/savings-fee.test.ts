// Unit test: the new savings fee rules (offline daily first-day amount, weekly/monthly deposit fee) and their splits.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cyclesSavedIn, cyclesSpanned, depositFee, feeCycleOf, feeSentence, planFeePreview, settleUpFee, termStart, type FeeRules } from '../src/lib/savings-fee'

const R: FeeRules = { dailyFirstAgentPct: 60, periodicFeePct: 7.5, periodicAgentPct: 60 }
const daily = (feePaid: number, deposit: number, dailyAmount = 500, cyclesSaved = 1) => ({ cadence: 'daily', dailyAmount, cyclesSaved, feePaid, deposit })

test('a daily deposit of one day takes that day as the fee, split 60/40', () => {
  assert.deepEqual(depositFee(daily(0, 500), R), { fee: 500, agent: 300, platform: 200 })
})

test('a bigger first deposit still only takes one day\'s amount', () => {
  assert.equal(depositFee(daily(0, 1500), R).fee, 500)
})

test('three part-payments of 300 take 300, then 200, then nothing', () => {
  let collected = 0
  const taken: number[] = []
  for (let i = 0; i < 3; i++) { const f = depositFee(daily(collected, 300), R).fee; taken.push(f); collected += f }
  assert.deepEqual(taken, [300, 200, 0])
})

test('a deposit smaller than what is owed is all fee', () => {
  assert.equal(depositFee(daily(0, 100), R).fee, 100)
})

test('a null cadence counts as daily', () => {
  assert.equal(depositFee({ cadence: null, dailyAmount: 500, cyclesSaved: 1, feePaid: 0, deposit: 500 }, R).fee, 500)
})

test('weekly and monthly take the percentage of each deposit, and the shares add up to the fee', () => {
  const w = depositFee({ cadence: 'weekly', dailyAmount: 1000, cyclesSaved: 1, feePaid: 0, deposit: 1001 }, R)
  assert.equal(w.fee, 75.08)
  assert.equal(w.agent + w.platform, w.fee)
  assert.equal(depositFee({ cadence: 'monthly', dailyAmount: 1000, cyclesSaved: 1, feePaid: 0, deposit: 1000 }, R).fee, 75)
})

test('a fee rate of 0 takes nothing', () => {
  assert.equal(depositFee({ cadence: 'weekly', dailyAmount: 1000, cyclesSaved: 1, feePaid: 0, deposit: 1000 }, { ...R, periodicFeePct: 0 }).fee, 0)
})

test('settle-up on a daily plan collects one day for each month saved in, less what was paid, capped at the balance', () => {
  const base = { cadence: 'daily', dailyAmount: 500, preGoLiveDeposits: 0 }
  assert.equal(settleUpFee({ ...base, cyclesSaved: 1, feePaid: 0, balance: 5000 }, R).fee, 500)
  assert.equal(settleUpFee({ ...base, cyclesSaved: 1, feePaid: 0, balance: 300 }, R).fee, 300)
  assert.equal(settleUpFee({ ...base, cyclesSaved: 1, feePaid: 500, balance: 5000 }, R).fee, 0)
  assert.deepEqual(settleUpFee({ ...base, cyclesSaved: 3, feePaid: 700, balance: 20000 }, R), { fee: 800, agent: 480, platform: 320 })
  assert.equal(settleUpFee({ ...base, cyclesSaved: 0, feePaid: 0, balance: 5000 }, R).fee, 0)
})

test('a new month owes a fresh day even after an earlier month paid', () => {
  assert.equal(depositFee(daily(500, 500, 500, 2), R).fee, 500)
  assert.equal(depositFee(daily(1000, 500, 500, 2), R).fee, 0)
})

test('an earlier unpaid month is taken straight away from the next saving, with this month\'s', () => {
  // October saved but never charged, November paid: the first December saving of 1,500 pays October and December.
  assert.deepEqual(depositFee(daily(500, 1500, 500, 3), R), { fee: 1000, agent: 600, platform: 400 })
  // A smaller saving is all fee; the rest comes from the next one.
  assert.equal(depositFee(daily(500, 600, 500, 3), R).fee, 600)
  assert.equal(depositFee(daily(1100, 600, 500, 3), R).fee, 400)
})

test('a fee cycle is 31 Lagos days from the start of the term', () => {
  const start = new Date('2026-11-08T00:00:00Z') // 8 Nov, 01:00 in Lagos
  assert.equal(feeCycleOf(new Date('2026-11-08T12:00:00Z'), start), 0)
  assert.equal(feeCycleOf(new Date('2026-12-08T12:00:00Z'), start), 0) // day 31
  assert.equal(feeCycleOf(new Date('2026-12-09T12:00:00Z'), start), 1) // day 32
  assert.equal(feeCycleOf(new Date('2026-11-07T12:00:00Z'), start), -1)
  // Lagos midnight, not UTC: 23:30 UTC on 7 Dec is already 8 Dec in Lagos (day 31), 23:30 UTC on 8 Dec is 9 Dec (day 32).
  assert.equal(feeCycleOf(new Date('2026-12-08T23:30:00Z'), start), 1)
  assert.equal(feeCycleOf(new Date('2026-12-07T23:30:00Z'), start), 0)
})

test('Amos (CST-93883): a 31-day plan from 8 Nov saved to 8 Dec is one cycle, so one fee, not one per calendar month', () => {
  const start = termStart({ maturityDate: new Date('2026-12-09T00:00:00Z'), periodDays: 31 })
  assert.equal(start.toISOString(), '2026-11-08T00:00:00.000Z')
  const days = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 10, 8 + i, 12)))
  assert.equal(cyclesSavedIn(days, start), 1)
  // His 1 Dec saving already paid November's fee, so it owes nothing more.
  assert.equal(depositFee({ cadence: 'daily', dailyAmount: 1000, cyclesSaved: 1, feePaid: 1000, deposit: 1000 }, R).fee, 0)
})

test('cycles saved in count each cycle once; cycles with no saving are not counted', () => {
  const start = new Date('2026-10-01T00:00:00Z')
  const d = (s: string) => new Date(s)
  assert.equal(cyclesSavedIn([d('2026-10-02T12:00:00Z'), d('2026-10-20T12:00:00Z'), d('2026-12-05T12:00:00Z')], start), 2)
  assert.equal(cyclesSavedIn([], start), 0)
})

test('a plan has one cycle per 31 days: 31 → 1, 62 → 2, 186 → 6, 365 → 12', () => {
  assert.equal(cyclesSpanned(31), 1)
  assert.equal(cyclesSpanned(62), 2)
  assert.equal(cyclesSpanned(186), 6)
  assert.equal(cyclesSpanned(365), 12)
  assert.equal(cyclesSpanned(0), 0)
})

test('settle-up on a weekly plan is the percentage of the older deposits still in the balance', () => {
  const base = { cadence: 'weekly', dailyAmount: 1000, cyclesSaved: 0, feePaid: 0 }
  assert.equal(settleUpFee({ ...base, balance: 30000, preGoLiveDeposits: 40000 }, R).fee, 2250)
  assert.equal(settleUpFee({ ...base, balance: 30000, preGoLiveDeposits: 0 }, R).fee, 0)
})

test('plan previews: daily shows one day per 31-day cycle, weekly the percentage of the total', () => {
  assert.deepEqual(planFeePreview({ cadence: 'daily', amountPerPayment: 500, totalSaved: 45000, periodicFeePct: 7.5, cycles: 4 }), { kind: 'first-day', total: 2000 })
  assert.deepEqual(planFeePreview({ cadence: 'weekly', amountPerPayment: 10000, totalSaved: 100000, periodicFeePct: 7.5, cycles: 3 }), { kind: 'percent', total: 7500 })
})

test('feeSentence says what the old rule says before go-live', () => {
  assert.equal(feeSentence({ live: false, cadence: 'daily', amountPerPayment: 500, periodicFeePct: 7.5 }), 'A platform fee is taken when they redeem.')
})

test('feeSentence for a live daily plan names one day\'s amount in every 31 days', () => {
  assert.equal(feeSentence({ live: true, cadence: 'daily', amountPerPayment: 500, periodicFeePct: 7.5 }), 'One day\'s savings (₦500) in every 31 days is the platform fee, taken from the first saving in each 31 days.')
})

test('feeSentence for a live weekly or monthly plan names the percentage', () => {
  assert.equal(feeSentence({ live: true, cadence: 'weekly', amountPerPayment: 10000, periodicFeePct: 7.5 }), 'A platform fee of 7.5% is taken from each deposit.')
  assert.equal(feeSentence({ live: true, cadence: 'monthly', amountPerPayment: 10000, periodicFeePct: 5 }), 'A platform fee of 5% is taken from each deposit.')
})

const flex = { cadence: 'flexible', dailyAmount: 0, cyclesSaved: 0, feePaid: 0 }

test('a flexible deposit takes no fee, even though it is not daily', () => {
  assert.deepEqual(depositFee({ ...flex, deposit: 2000 }, R), { fee: 0, agent: 0, platform: 0 })
})

test('settle-up on a flexible plan owes nothing here (its charge is worked out from the end date)', () => {
  assert.deepEqual(settleUpFee({ ...flex, balance: 30000, preGoLiveDeposits: 30000 }, R), { fee: 0, agent: 0, platform: 0 })
})

test('a flexible plan preview has no per-deposit fee', () => {
  assert.deepEqual(planFeePreview({ cadence: 'flexible', amountPerPayment: 0, totalSaved: 0, periodicFeePct: 7.5, cycles: 1 }), { kind: 'flexible', total: 0 })
})

test('feeSentence for flexible names the commission and the penalty (cash) or only the penalty (online)', () => {
  const base = { live: true, cadence: 'flexible', amountPerPayment: 0, periodicFeePct: 7.5 }
  assert.equal(feeSentence({ ...base, flexible: { cashCommissionPct: 5, penaltyPct: 5, online: false } }), '5% is taken when they redeem, plus 5% if they stop before the end date.')
  assert.equal(feeSentence({ ...base, flexible: { cashCommissionPct: 5, penaltyPct: 5, online: true } }), 'No charge if you keep it to the end date. Stopping early costs 5%.')
  assert.equal(feeSentence({ ...base, live: false, flexible: { cashCommissionPct: 5, penaltyPct: 5, online: true } }), 'No charge if you keep it to the end date. Stopping early costs 5%.')
})
