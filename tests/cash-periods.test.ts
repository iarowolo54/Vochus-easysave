// Unit test: weekly and monthly cash plans are paid by the period; a period is paid only when its full amount is in.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cashPeriods, isCashPeriodPlan, periodFor, periodPaymentError, stampFor, lagosKey } from '../src/lib/cash-periods'

// 13:00 Lagos on each day, so the stamp is safely inside that Lagos day.
const on = (key: string) => `${key}T12:00:00.000Z`

const weekly = { startDate: on('2026-10-06'), periodDays: 168, dailyAmount: 1000 / 7, cadence: 'weekly' }
const monthly = { startDate: on('2026-11-14'), periodDays: 365, dailyAmount: 10000 / 30, cadence: 'monthly' }

test('only cash weekly and monthly plans are paid by the period', () => {
  assert.equal(isCashPeriodPlan({ source: 'agent', cadence: 'weekly' }), true)
  assert.equal(isCashPeriodPlan({ source: 'agent', cadence: 'monthly' }), true)
  assert.equal(isCashPeriodPlan({ source: 'agent', cadence: 'daily' }), false)
  assert.equal(isCashPeriodPlan({ source: 'self', cadence: 'weekly' }), false)
  assert.equal(isCashPeriodPlan({ source: 'agent', cadence: 'flexible' }), false)
})

test('a weekly plan has whole weeks at the exact weekly amount (no per-day rounding)', () => {
  const p = cashPeriods(weekly, [], '2026-10-06')
  assert.equal(p.length, 24)
  assert.ok(p.every(x => x.price === 1000))
  assert.deepEqual([p[0].key, p[0].lastKey, p[1].key], ['2026-10-06', '2026-10-12', '2026-10-13'])
})

test('a 365-day monthly plan: 12 months of 10,000 then a 5-day month charged for its days', () => {
  const p = cashPeriods(monthly, [], '2026-11-14')
  assert.equal(p.length, 13)
  assert.ok(p.slice(0, 12).every(x => x.price === 10000))
  assert.equal(p[12].price, 1666.67)
  assert.equal(p[12].lastKey, '2027-11-13')
})

test('part payments: the week is paid only when it reaches its full amount', () => {
  const deps = [{ createdAt: on('2026-10-07'), amount: 500 }]
  let p = cashPeriods(weekly, deps, '2026-10-08')
  assert.deepEqual([p[0].paid, p[0].left, p[0].state], [500, 500, 'part'])
  deps.push({ createdAt: on('2026-10-10'), amount: 500 })
  p = cashPeriods(weekly, deps, '2026-10-08')
  assert.deepEqual([p[0].paid, p[0].left, p[0].state], [1000, 0, 'paid'])
})

test('CST-32290: days recorded at 142.86 leave the real shortfall, and the top-ups close each week exactly', () => {
  const day = (k: string, amount = 142.86) => ({ createdAt: on(k), amount })
  const deps = ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map(k => day(k))
  const p = cashPeriods(weekly, deps, '2026-11-29')
  const short = p.filter(x => x.state === 'part').map(x => [x.key, x.left])
  assert.deepEqual(short, [['2026-10-06', 285.7], ['2026-10-27', 714.28], ['2026-11-03', 571.42]])
  assert.equal(Math.round(short.reduce((t, [, l]) => t + (l as number), 0) * 100) / 100, 1571.4)
  const fixed = cashPeriods(weekly, [...deps, day('2026-10-12', 285.7), day('2026-10-31', 714.28), day('2026-11-09', 571.42)], '2026-11-29')
  assert.deepEqual(fixed.slice(0, 5).map(x => x.state), ['paid', 'missed', 'missed', 'paid', 'paid'])
})

test('Olapade: 30 days of 333.33 plus the 0.10 correction is exactly one paid month', () => {
  const deps = Array.from({ length: 30 }, (_, i) => ({ createdAt: on(`2026-${i < 17 ? '11' : '12'}-${String(i < 17 ? 14 + i : i - 16).padStart(2, '0')}`), amount: 333.33 }))
  deps.push({ createdAt: '2026-11-29T20:40:56.000Z', amount: 0.1 })
  const p = cashPeriods(monthly, deps, '2026-11-29')
  assert.deepEqual([p[0].paid, p[0].left, p[0].state, p[1].state], [10000, 0, 'paid', 'upcoming'])
})

test('states: missed, due and upcoming by the Lagos day', () => {
  const p = cashPeriods(weekly, [], '2026-10-14')
  assert.deepEqual(p.slice(0, 3).map(x => x.state), ['missed', 'due', 'upcoming'])
})

test('deposits are placed by the Lagos day, not UTC (23:30 UTC is the next day in Lagos)', () => {
  const p = cashPeriods(weekly, [{ createdAt: '2026-10-12T23:30:00.000Z', amount: 1000 }], '2026-10-20')
  assert.deepEqual([p[0].state, p[1].state], ['missed', 'paid'])
})

test('a payment is refused over what is left, and once the period is paid in full', () => {
  const p = cashPeriods(weekly, [{ createdAt: on('2026-10-06'), amount: 700 }], '2026-10-06')
  const wk = periodFor(p, '2026-10-08')
  assert.equal(periodPaymentError(wk, 300, 'weekly'), null)
  assert.match(periodPaymentError(wk, 300.01, 'weekly') ?? '', /₦300 left/)
  const full = cashPeriods(weekly, [{ createdAt: on('2026-10-06'), amount: 1000 }], '2026-10-06')
  assert.equal(periodPaymentError(periodFor(full, '2026-10-06'), 1, 'weekly'), 'This week is already paid in full.')
  assert.equal(periodPaymentError(periodFor(full, '2027-12-01'), 1, 'weekly'), 'That day isn’t part of this plan.')
  assert.match(periodPaymentError(periodFor(cashPeriods(monthly, [], '2026-11-14'), '2026-11-20'), 20000, 'monthly') ?? '', /This month has ₦10,000 left/)
})

test('stamps: the current period now, a past one on its last day, a future one on its first', () => {
  const now = new Date('2026-10-14T09:00:00.000Z')
  const p = cashPeriods(weekly, [], lagosKey(now))
  assert.equal(stampFor(p[1], now).getTime(), now.getTime())
  assert.equal(lagosKey(stampFor(p[0], now)), '2026-10-12')
  assert.equal(lagosKey(stampFor(p[2], now)), '2026-10-20')
})

test('customer card: only a period paid in full shows as saved; a one-payment month shows all its days saved', async () => {
  const { cashCardSlots } = await import('../src/lib/cash-periods')
  const weeks = [{ key: '2026-10-06', state: 'saved' as const }, { key: '2026-10-13', state: 'saved' as const }, { key: '2026-10-20', state: 'upcoming' as const }]
  const wp = cashPeriods(weekly, [{ createdAt: on('2026-10-06'), amount: 714.3 }, { createdAt: on('2026-10-14'), amount: 1000 }], '2026-10-15')
  assert.deepEqual(cashCardSlots(weeks, wp, '2026-10-15', true).map(s => s.state), ['missed', 'saved', 'upcoming'])
  const days = ['2026-11-14', '2026-11-29', '2026-12-13', '2026-12-14'].map(key => ({ key, state: 'missed' as const }))
  const mp = cashPeriods(monthly, [{ createdAt: on('2026-11-29'), amount: 10000 }], '2026-11-29')
  assert.deepEqual(cashCardSlots(days, mp, '2026-11-29', false).map(s => s.state), ['saved', 'saved', 'saved', 'upcoming'])
  const part = cashPeriods(monthly, [{ createdAt: on('2026-11-20'), amount: 4000 }], '2026-11-29')
  assert.deepEqual(cashCardSlots(days, part, '2026-11-29', false).map(s => s.state), ['missed', 'today', 'upcoming', 'upcoming'])
})
