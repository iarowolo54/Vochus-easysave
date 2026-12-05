//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-period.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dayKeysOf, periodLabel, presetRange, previousRange, rangeOf, workingDays } from '../src/lib/reports/period'

test('a one-day range starts at WAT midnight', () => {
  const r = rangeOf('2026-12-03', '2026-12-03')
  assert.equal(r.start.toISOString(), '2026-12-02T23:00:00.000Z')
  assert.equal(r.end.toISOString(), '2026-12-03T23:00:00.000Z')
  assert.equal(r.days, 1)
})

test('ranges reject end before start and more than 366 days', () => {
  assert.throws(() => rangeOf('2026-12-03', '2026-12-02'), RangeError)
  assert.throws(() => rangeOf('2026-01-01', '2027-01-02'), RangeError)
  assert.throws(() => rangeOf('2026-13-01', '2026-13-02'), RangeError)
  assert.equal(rangeOf('2026-01-01', '2027-01-01').days, 366)
})

test('presets: weeks run Monday to Sunday in WAT', () => {
  const now = new Date('2026-12-04T10:00:00Z') // Friday
  assert.deepEqual([presetRange('last-week', now).from, presetRange('last-week', now).to], ['2026-11-23', '2026-11-29'])
  assert.deepEqual([presetRange('this-week', now).from, presetRange('this-week', now).to], ['2026-11-30', '2026-12-04'])
  assert.deepEqual([presetRange('today', now).from, presetRange('yesterday', now).from], ['2026-12-04', '2026-12-03'])
  assert.deepEqual([presetRange('this-month', now).from, presetRange('this-month', now).to], ['2026-12-01', '2026-12-04'])
  assert.deepEqual([presetRange('last-month', now).from, presetRange('last-month', now).to], ['2026-11-01', '2026-11-30'])
  // 23:30 UTC on the 4th is already the 5th in Lagos
  assert.equal(presetRange('today', new Date('2026-12-04T23:30:00Z')).from, '2026-12-05')
})

test('previous range: same length, or the previous calendar month for a whole month', () => {
  const m = previousRange(rangeOf('2026-11-01', '2026-11-30'))
  assert.deepEqual([m.from, m.to], ['2026-10-01', '2026-10-31'])
  const d = previousRange(rangeOf('2026-12-03', '2026-12-03'))
  assert.deepEqual([d.from, d.to], ['2026-12-02', '2026-12-02'])
  const w = previousRange(rangeOf('2026-11-23', '2026-11-29'))
  assert.deepEqual([w.from, w.to], ['2026-11-16', '2026-11-22'])
  const mar = previousRange(rangeOf('2026-03-01', '2026-03-31'))
  assert.deepEqual([mar.from, mar.to], ['2026-02-01', '2026-02-28'])
})

test('working days are Monday to Saturday', () => {
  assert.equal(workingDays(rangeOf('2026-11-01', '2026-11-30')), 25)
  assert.equal(workingDays(rangeOf('2026-11-29', '2026-11-29')), 0) // a Sunday
})

test('day keys of a range', () => {
  assert.deepEqual(dayKeysOf(rangeOf('2026-11-29', '2026-12-01')), ['2026-11-29', '2026-11-30', '2026-12-01'])
})

test('period labels', () => {
  assert.equal(periodLabel(rangeOf('2026-12-03', '2026-12-03')), 'Thursday, 3 December 2026')
  assert.equal(periodLabel(rangeOf('2026-11-01', '2026-11-30')), 'November 2026')
  assert.equal(periodLabel(rangeOf('2026-11-24', '2026-11-30')), '24 – 30 November 2026')
  assert.equal(periodLabel(rangeOf('2026-11-24', '2026-12-02')), '24 November – 2 December 2026')
  assert.equal(periodLabel(rangeOf('2026-12-20', '2027-01-05')), '20 December 2026 – 5 January 2027')
  assert.equal(periodLabel(rangeOf('2026-11-01', '2026-11-15')), '1 – 15 November 2026')
})
