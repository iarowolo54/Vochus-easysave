import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newReferralCode, normalizeReferralCode, REFERRAL_ALPHABET } from '../src/lib/referral-code'

test('codes are 6 characters from the unambiguous alphabet', () => {
  assert.equal(REFERRAL_ALPHABET, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789')
  for (let i = 0; i < 1000; i++) assert.match(newReferralCode(), /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
})

test('typed codes are tidied: spaces, dashes and case do not matter', () => {
  assert.equal(normalizeReferralCode(' ab3-d e9 '), 'AB3DE9')
})

test('anything that cannot be a code is null', () => {
  assert.equal(normalizeReferralCode('AB0DE9'), null)
  assert.equal(normalizeReferralCode('AB3DE'), null)
  assert.equal(normalizeReferralCode(42), null)
  assert.equal(normalizeReferralCode(null), null)
})
