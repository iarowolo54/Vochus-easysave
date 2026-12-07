import { test } from 'node:test'
import assert from 'node:assert/strict'
import { referrerError, type ReferrerFacts } from '../src/lib/referral'

const ada: ReferrerFacts = { id: 'c1', agentId: 'a1', status: 'Active', phone: '08031234567', firstName: 'Ada', lastName: 'Obi', type: 'offline' }

test('no customer with that code', () => {
  assert.equal(referrerError(null, { agentId: 'a1' }), 'No customer has this code. Check it and try again.')
})

test('a code from another agent’s customer is blocked', () => {
  assert.equal(referrerError(ada, { agentId: 'a2' }), 'This code belongs to a customer of another agent.')
})

test('a closed or converted customer’s code cannot be used', () => {
  for (const status of ['Suspended', 'Converted', 'Closed']) {
    assert.equal(referrerError({ ...ada, status }, { agentId: 'a1' }), 'This customer’s account isn’t active, so their code can’t be used.')
  }
})

test('nobody can use their own code, however the phone is written', () => {
  assert.equal(referrerError(ada, { agentId: 'a1', newPhone: '+2348031234567' }), 'You can’t use your own code.')
})

test('an active customer of the same agent, different person: fine', () => {
  assert.equal(referrerError(ada, { agentId: 'a1', newPhone: '08099999999' }), null)
  assert.equal(referrerError(ada, { agentId: 'a1' }), null)
})

import { referralOnApproval } from '../src/lib/referral'

test('approval: a still-valid referrer is kept', () => {
  assert.deepEqual(referralOnApproval(ada, { agentId: 'a1', phone: '08099999999' }), { referredBy: 'c1', dropped: null })
})

test('approval: a referrer who moved agent is dropped, with the reason, and the customer is still created', () => {
  assert.deepEqual(referralOnApproval({ ...ada, agentId: 'a9' }, { agentId: 'a1', phone: '08099999999' }), { referredBy: null, dropped: 'Referral not counted: Ada O. had moved to another agent by the time this account was opened.' })
})

test('approval: the saved reason says what happened, in plain words, for each case', () => {
  assert.equal(referralOnApproval({ ...ada, status: 'Closed' }, { agentId: 'a1', phone: '08099999999' }).dropped,
    'Referral not counted: Ada O.’s account was not active by the time this account was opened.')
  assert.equal(referralOnApproval(ada, { agentId: 'a1', phone: ada.phone }).dropped,
    'Referral not counted: the code belongs to the same person (same phone number).')
})

test('approval: no code given — nothing to drop', () => {
  assert.deepEqual(referralOnApproval(null, { agentId: 'a1', phone: '08099999999' }), { referredBy: null, dropped: null })
})

import { linkReferrerError, LINK_CLOSED, referralLinkPath } from '../src/lib/referral'

const tunde = { ...ada, id: 'c2', type: 'online', email: 'tunde@example.test', phone: '08035551202' }

test('link: an active online customer whose agent is active — the link works', () => {
  assert.equal(linkReferrerError(tunde, true), null)
  assert.equal(linkReferrerError(tunde, true, { phone: '08099999999', email: 'new@example.test' }), null)
})

test('link: unknown code, a cash customer, an inactive customer or an inactive agent — the link is closed', () => {
  assert.equal(linkReferrerError(null, true), LINK_CLOSED)
  assert.equal(linkReferrerError({ ...tunde, type: 'offline' }, true), LINK_CLOSED)
  assert.equal(linkReferrerError({ ...tunde, status: 'Closed' }, true), LINK_CLOSED)
  assert.equal(linkReferrerError(tunde, false), LINK_CLOSED)
  assert.equal(LINK_CLOSED, 'This link is no longer active. Ask the person who sent it for a new one, or contact Vochus.')
})

test('link: nobody signs up through their own link, by phone or email', () => {
  assert.equal(linkReferrerError(tunde, true, { phone: '+2348035551202' }), 'You can’t sign up with your own link.')
  assert.equal(linkReferrerError(tunde, true, { email: ' TUNDE@example.test ' }), 'You can’t sign up with your own link.')
})

test('link: the path carries only the code', () => {
  assert.equal(referralLinkPath('TQ7KM2'), '/customer/enroll?r=TQ7KM2')
})
