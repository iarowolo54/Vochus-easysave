import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bonusDecision } from '../src/lib/referral-bonus'
import type { ReferralSettings } from '../src/lib/referral-settings'

const on: ReferralSettings = { on: true, onlineAmount: 500, cashAmount: 300, minSaving: 0, onSince: '2026-12-01T00:00:00.000Z' }
const base = { settings: on, referredBy: 'c1', alreadyPaid: false, feeOwed: 0, firstSavingAt: new Date('2026-12-05'), savedTotal: 200, referrerType: 'offline' }

test('pays the cash amount to a cash referrer, the online amount to an online referrer', () => {
  assert.deepEqual(bonusDecision(base), { pay: true, amount: 300 })
  assert.deepEqual(bonusDecision({ ...base, referrerType: 'online' }), { pay: true, amount: 500 })
})

test('nothing while switched off', () => {
  assert.deepEqual(bonusDecision({ ...base, settings: { ...on, on: false } }), { pay: false, reason: 'off' })
})

test('nothing for a customer nobody referred', () => {
  assert.deepEqual(bonusDecision({ ...base, referredBy: null }), { pay: false, reason: 'not_referred' })
})

test('never twice', () => {
  assert.deepEqual(bonusDecision({ ...base, alreadyPaid: true }), { pay: false, reason: 'already_paid' })
})

test('waits while a registration fee is still owed from savings', () => {
  assert.deepEqual(bonusDecision({ ...base, feeOwed: 500 }), { pay: false, reason: 'fee_owed' })
})

test('waits for a first saving', () => {
  assert.deepEqual(bonusDecision({ ...base, firstSavingAt: null }), { pay: false, reason: 'no_saving' })
})

test('a first saving from before the switch was turned on earns nothing', () => {
  assert.deepEqual(bonusDecision({ ...base, firstSavingAt: new Date('2026-11-30T23:59:00Z') }), { pay: false, reason: 'before_on' })
})

test('a zero amount for this type pays nothing', () => {
  assert.deepEqual(bonusDecision({ ...base, settings: { ...on, cashAmount: 0 } }), { pay: false, reason: 'zero_amount' })
})

import { backfillEvents } from '../src/lib/notification-sweep'

test('the nightly safety net rebuilds the bonus notice with the live dedupe key', () => {
  const at = new Date('2026-12-05T10:00:00Z')
  const events = backfillEvents({
    savings: [], collections: [], withdrawals: [], topUps: [],
    referralBonuses: [{ id: 'b1', referrerId: 'c1', amount: 300, createdAt: at, referredFirstName: 'tunde' }],
  }, { since: new Date('2026-12-04T00:00:00Z') })
  assert.equal(events.length, 1)
  assert.equal(events[0].dedupeKey, 'referral-bonus:b1')
  assert.deepEqual(events[0].recipient, { type: 'customer', id: 'c1' })
  assert.equal(events[0].title, 'Your referral bonus of ₦300 is in')
})

import { catchUpWhere } from '../src/lib/referral-bonus'

test('catch-up only picks customers who can actually be paid', () => {
  const now = new Date('2026-12-06T00:00:00Z')
  const w = catchUpWhere({ on: true, onlineAmount: 500, cashAmount: 0, minSaving: 0, onSince: '2026-12-01T00:00:00.000Z' }, now)
  // first saving on/after the later of onSince and 60 days ago: no saving before it at all
  assert.deepEqual(w.NOT, { transactions: { some: { type: 'saving', status: 'Done', createdAt: { lt: new Date('2026-12-01T00:00:00.000Z') } } } })
  // a zero cash amount: only online referrers can be paid; referrer must be active
  assert.deepEqual(w.referrer, { status: 'Active', type: 'online' })
  assert.equal(w.bonusFor, null)
})

test('catch-up with both amounts set accepts either referrer type; window is 60 days when on for longer', () => {
  const now = new Date('2026-12-06T00:00:00Z')
  const w = catchUpWhere({ on: true, onlineAmount: 500, cashAmount: 300, minSaving: 0, onSince: '2026-01-01T00:00:00.000Z' }, now)
  assert.deepEqual(w.referrer, { status: 'Active' })
  assert.deepEqual(w.NOT.transactions.some.createdAt, { lt: new Date(now.getTime() - 60 * 86_400_000) })
})

test('the friend must have saved at least the set amount (counting all their savings) before the bonus is paid', () => {
  const min = { ...on, minSaving: 1000 }
  assert.deepEqual(bonusDecision({ ...base, settings: min, savedTotal: 999.99 }), { pay: false, reason: 'below_min' })
  assert.deepEqual(bonusDecision({ ...base, settings: min, savedTotal: 1000 }), { pay: true, amount: 300 })
  assert.deepEqual(bonusDecision({ ...base, settings: { ...on, minSaving: 0 }, savedTotal: 50 }), { pay: true, amount: 300 })
})
