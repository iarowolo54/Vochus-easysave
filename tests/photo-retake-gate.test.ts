import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentMaySendPhoto, photoRetakeOf } from '../src/lib/customer-photo-request'

test('an agent can always add a photo for a customer who has none', () => {
  assert.equal(agentMaySendPhoto(false, null), true)
  assert.equal(agentMaySendPhoto(false, { status: 'Rejected' }), true)
})

test('an approved photo can only be replaced after the office asks', () => {
  assert.equal(agentMaySendPhoto(true, null), false)
  assert.equal(agentMaySendPhoto(true, { status: 'Approved' }), false)
  assert.equal(agentMaySendPhoto(true, { status: 'Requested' }), true)
  assert.equal(agentMaySendPhoto(true, { status: 'Pending' }), true)
  assert.equal(agentMaySendPhoto(true, { status: 'Rejected' }), true)
})

test('the agent sees where an office ask stands, only for customers with a photo', () => {
  assert.equal(photoRetakeOf(true, null), null)
  assert.equal(photoRetakeOf(false, { status: 'Requested', rejectReason: 'Blurry' }), null)
  assert.equal(photoRetakeOf(true, { status: 'Approved', rejectReason: null }), null)
  assert.deepEqual(photoRetakeOf(true, { status: 'Requested', rejectReason: 'Blurry' }), { state: 'asked', reason: 'Blurry' })
  assert.deepEqual(photoRetakeOf(true, { status: 'Pending', rejectReason: null }), { state: 'pending', reason: null })
  assert.deepEqual(photoRetakeOf(true, { status: 'Rejected', rejectReason: 'Face hidden' }), { state: 'rejected', reason: 'Face hidden' })
})
