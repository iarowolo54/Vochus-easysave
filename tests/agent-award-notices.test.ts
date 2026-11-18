// Unit test: the monthly bonus and Agent of the Month notices, and that the nightly safety net rebuilds them with the live keys.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notifications } from '../src/lib/notifications'
import { backfillEvents } from '../src/lib/notification-sweep'

const SINCE = new Date('2026-11-17T00:00:00Z')
const empty = { savings: [], collections: [], withdrawals: [], topUps: [] }

test('monthly bonus notice names the amount, the month and lands on Commission', () => {
  const [e] = notifications.monthlyAwardPaid({ awardId: 'a1', agentId: 'g1', amount: 10000, count: 20, period: '2026-11' })
  assert.equal(e.recipient.type, 'agent')
  assert.equal(e.recipient.id, 'g1')
  assert.match(e.title, /₦10,000/)
  assert.match(e.body ?? '', /November 2026/)
  assert.match(e.body ?? '', /20/)
  assert.equal(e.href, '/dashboard/commission')
  assert.equal(e.dedupeKey, 'monthly-award:a1')
})

test('Agent of the Month notice is keyed on the month', () => {
  const [e] = notifications.agentOfTheMonth({ agentId: 'g1', period: '2026-10', count: 20 })
  assert.match(e.title, /October 2026/)
  assert.equal(e.dedupeKey, 'agent-of-month:2026-10')
  assert.equal(e.href, '/dashboard#agent-of-the-month')
})

test('the safety net rebuilds both with the live keys', () => {
  const at = new Date('2026-11-18T08:00:00Z')
  const ev = backfillEvents({
    ...empty,
    monthlyAwards: [{ id: 'a1', agentId: 'g1', amount: 10000, customersCounted: 20, period: '2026-11', createdAt: at }],
    monthlyWinners: [{ period: '2026-10', agentId: 'g1', customersCounted: 20, generatedAt: at }],
  }, { since: SINCE })
  assert.deepEqual(ev.map(e => e.dedupeKey), ['monthly-award:a1', 'agent-of-month:2026-10'])
})

test('the safety net leaves older ones alone', () => {
  const old = new Date('2026-11-01T08:00:00Z')
  const ev = backfillEvents({
    ...empty,
    monthlyAwards: [{ id: 'a1', agentId: 'g1', amount: 10000, customersCounted: 20, period: '2026-11', createdAt: old }],
    monthlyWinners: [{ period: '2026-10', agentId: 'g1', customersCounted: 20, generatedAt: old }],
  }, { since: SINCE })
  assert.equal(ev.length, 0)
})
