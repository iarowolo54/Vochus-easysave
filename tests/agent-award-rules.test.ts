// Unit tests for the monthly award's pure rules (src/lib/agent-award-rules.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AWARD_DEFAULTS, periodOf, periodRange, previousPeriod, monthLabel, parseAwardSettings, validateAwardSettings,
  awardDecision, pickWinner,
} from '../src/lib/agent-award-rules'

test('periods follow Lagos time: 23:30 UTC on 31 Oct is 1 Nov', () => {
  assert.equal(periodOf(new Date('2026-10-31T23:30:00Z')), '2026-11')
  assert.equal(periodOf(new Date('2026-10-31T22:59:00Z')), '2026-10')
  assert.equal(periodOf(new Date('2026-11-30T22:59:00Z')), '2026-11')
})

test('periodRange is Lagos midnight to Lagos midnight', () => {
  const r = periodRange('2026-11')
  assert.equal(r.start.toISOString(), '2026-10-31T23:00:00.000Z')
  assert.equal(r.end.toISOString(), '2026-11-30T23:00:00.000Z')
  assert.equal(periodRange('2026-12').end.toISOString(), '2026-12-31T23:00:00.000Z')
})

test('previousPeriod crosses the year', () => {
  assert.equal(previousPeriod('2026-01'), '2025-12')
  assert.equal(previousPeriod('2026-11'), '2026-10')
})

test('monthLabel reads as a month and year', () => {
  assert.equal(monthLabel('2026-10'), 'October 2026')
})

const on = { ...AWARD_DEFAULTS, enabled: true, enabledFrom: '2026-11' }

test('awardDecision pays at the threshold, not below', () => {
  assert.equal(awardDecision({ settings: on, period: '2026-11', counted: 19, agentStatus: 'Active' }), 'below')
  assert.equal(awardDecision({ settings: on, period: '2026-11', counted: 20, agentStatus: 'Active' }), 'pay')
  assert.equal(awardDecision({ settings: on, period: '2026-11', counted: 30, agentStatus: 'Active' }), 'pay')
})

test('awardDecision: off, before go-live, inactive agent', () => {
  assert.equal(awardDecision({ settings: { ...on, enabled: false }, period: '2026-11', counted: 25, agentStatus: 'Active' }), 'disabled')
  assert.equal(awardDecision({ settings: on, period: '2026-10', counted: 25, agentStatus: 'Active' }), 'before-go-live')
  assert.equal(awardDecision({ settings: on, period: '2026-11', counted: 25, agentStatus: 'Suspended' }), 'agent-inactive')
})

const d = (s: string) => new Date(s)
const days = (n: number, last: string) => [...Array(n - 1).fill(d('2026-11-02T10:00:00Z')), d(last)]

test('pickWinner: most customers wins', () => {
  assert.deepEqual(pickWinner([
    { agentId: 'A', firstSavedAt: days(5, '2026-11-05T10:00:00Z') },
    { agentId: 'B', firstSavedAt: days(8, '2026-11-20T10:00:00Z') },
  ], 1), { agentId: 'B', count: 8 })
})

test('pickWinner: a tie goes to whoever reached the count first', () => {
  assert.equal(pickWinner([
    { agentId: 'B', firstSavedAt: days(5, '2026-11-20T10:00:00Z') },
    { agentId: 'A', firstSavedAt: days(5, '2026-11-10T10:00:00Z') },
  ], 1)?.agentId, 'A')
})

test('pickWinner: below the minimum, or nobody, gives no winner', () => {
  assert.equal(pickWinner([{ agentId: 'A', firstSavedAt: days(2, '2026-11-05T10:00:00Z') }], 3), null)
  assert.equal(pickWinner([], 1), null)
})

const valid = {
  requiredCustomers: 20, rewardAmount: 10000, enabled: true, winnerMin: 1,
  signatoryName: '  Vochus Management ', signatureImage: null, contactEmail: 'info@vochuseasysave.com', contactPhone: '+234 803 394 8570',
}

test('validateAwardSettings refuses bad numbers', () => {
  for (const requiredCustomers of [0, -1, 'abc', 5000, 2.5]) {
    assert.equal(validateAwardSettings({ ...valid, requiredCustomers }).ok, false, String(requiredCustomers))
  }
  assert.equal(validateAwardSettings({ ...valid, rewardAmount: -5 }).ok, false)
  assert.equal(validateAwardSettings({ ...valid, rewardAmount: 2_000_000 }).ok, false)
  assert.equal(validateAwardSettings({ ...valid, winnerMin: 0 }).ok, false)
  assert.equal(validateAwardSettings({ ...valid, signatureImage: 'javascript:alert(1)' }).ok, false)
  assert.equal(validateAwardSettings(null).ok, false)
})

test('validateAwardSettings accepts a good body and trims text', () => {
  const r = validateAwardSettings(valid)
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(r.value.signatoryName, 'Vochus Management')
})

test('parseAwardSettings falls back to defaults', () => {
  assert.deepEqual(parseAwardSettings('not json'), AWARD_DEFAULTS)
  assert.deepEqual(parseAwardSettings(null), AWARD_DEFAULTS)
  assert.equal(parseAwardSettings('{"requiredCustomers":5}').requiredCustomers, 5)
  assert.equal(parseAwardSettings('{"requiredCustomers":5}').rewardAmount, 10000)
})

test('the nightly re-check covers last month too, so a bonus missed on the last evening is still paid', async () => {
  const { reconcilePeriods } = await import('../src/lib/agent-award-rules')
  assert.deepEqual(reconcilePeriods(new Date('2026-11-01T00:30:00Z')), ['2026-10', '2026-11'])
  assert.deepEqual(reconcilePeriods(new Date('2027-01-15T10:00:00Z')), ['2026-12', '2027-01'])
})
