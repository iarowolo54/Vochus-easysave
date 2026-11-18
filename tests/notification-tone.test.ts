// Unit test: every notice has its own icon (none falls back to the plain clock), and the award notices look like awards.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NOTIFICATION_TONE, toneOf } from '../src/lib/notification-tone'

test('the monthly bonus and Agent of the Month notices use the gift icon', () => {
  assert.deepEqual(toneOf('monthly_award_paid'), ['in', 'gift'])
  assert.deepEqual(toneOf('agent_of_the_month'), ['in', 'gift'])
})

test('sign-up, photo and upgrade notices have icons too', () => {
  for (const k of ['customer_request_approved', 'customer_request_denied', 'customer_photo_approved', 'agent_upgrade_approved', 'fee_refunded', 'commission_returned']) {
    assert.ok(k in NOTIFICATION_TONE, k)
  }
})

test('an unknown kind falls back to the plain icon', () => {
  assert.deepEqual(toneOf('something_new'), ['out', 'pending'])
})
