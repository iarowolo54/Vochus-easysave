import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notifications } from '../src/lib/notifications'
import { backfillEvents } from '../src/lib/notification-sweep'
import { toneOf } from '../src/lib/notification-tone'

test('the prize notice goes to the new customer and opens the bonus page', () => {
  const [e] = notifications.spinPrizeWon({ playId: 'p1', customerId: 'c1', amount: 5000 })
  assert.deepEqual(e.recipient, { type: 'customer', id: 'c1' })
  assert.equal(e.kind, 'spin_prize_won')
  assert.equal(e.title, 'Your Spin & Win prize of ₦5,000 is in')
  assert.equal(e.href, '/customer/referral')
  assert.equal(e.dedupeKey, 'spin-prize:p1')
  assert.deepEqual(toneOf('spin_prize_won'), ['in', 'gift'])
})

test('the nightly net rebuilds a claimed prize in the window, not an old one', () => {
  const since = new Date('2026-12-10T00:00:00Z')
  const rows = {
    savings: [], collections: [], withdrawals: [], topUps: [],
    spinPrizes: [
      { id: 'p1', customerId: 'c1', amount: 5000, claimedAt: new Date('2026-12-11T00:00:00Z') },
      { id: 'p0', customerId: 'c0', amount: 2000, claimedAt: new Date('2026-12-01T00:00:00Z') },
    ],
  }
  const out = backfillEvents(rows, { since }).filter(e => e.kind === 'spin_prize_won')
  assert.deepEqual(out.map(e => e.dedupeKey), ['spin-prize:p1'])
})
