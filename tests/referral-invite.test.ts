import { test } from 'node:test'
import assert from 'node:assert/strict'
import { referralInviteState, REFERRAL_INVITE_HOURS, inviteClosedMessage } from '../src/lib/referral-invite'

const sent = new Date('2026-12-01T10:00:00Z')
const hour = 3_600_000

test('a referral sign-up link works for 48 hours', () => {
  assert.equal(REFERRAL_INVITE_HOURS, 48)
  const inv = { referrerId: 'c1', usedAt: null, createdAt: sent }
  assert.equal(referralInviteState(inv, new Date(sent.getTime() + 48 * hour - 1)), 'ok')
  assert.equal(referralInviteState(inv, new Date(sent.getTime() + 48 * hour)), 'expired')
})

test('a referral sign-up link works once', () => {
  assert.equal(referralInviteState({ referrerId: 'c1', usedAt: new Date('2026-12-02'), createdAt: sent }, new Date('2026-12-02T12:00:00Z')), 'used')
})

test('an agent’s general invite link (no referral) is not affected', () => {
  assert.equal(referralInviteState({ referrerId: null, usedAt: new Date('2026-12-02'), createdAt: new Date('2025-01-01') }, new Date('2026-12-06')), 'ok')
})

test('the person is told what to do', () => {
  assert.equal(inviteClosedMessage('expired'), 'This sign-up link has expired. Ask your agent to send you a new one.')
  assert.equal(inviteClosedMessage('used'), 'This sign-up link has already been used. If that wasn’t you, ask your agent to send you a new one.')
})
