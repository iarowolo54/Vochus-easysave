import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseReferralSettings, amountFor, REFERRAL_DEFAULTS, type ReferralSettings } from '../src/lib/referral-settings'

const now = new Date('2026-12-05T10:00:00Z')
const off: ReferralSettings = { ...REFERRAL_DEFAULTS }

test('ships off with no amounts', () => {
  assert.deepEqual(REFERRAL_DEFAULTS, { on: false, onlineAmount: 0, cashAmount: 0, minSaving: 0, onSince: null })
})

test('amounts are whole naira from 0 to 100,000', () => {
  for (const bad of [-1, 100001, 10.5, 'x', NaN]) {
    const r = parseReferralSettings({ on: false, onlineAmount: bad, cashAmount: 0 }, off, now)
    assert.deepEqual(r, { ok: false, error: 'Enter an amount from ₦0 to ₦100,000.' })
  }
})

test('cannot turn on with no amount set', () => {
  assert.deepEqual(parseReferralSettings({ on: true, onlineAmount: 0, cashAmount: 0 }, off, now), { ok: false, error: 'Set at least one bonus amount before turning it on.' })
})

test('turning on stamps onSince; staying on keeps it; turning off clears it', () => {
  const r1 = parseReferralSettings({ on: true, onlineAmount: 500, cashAmount: 300 }, off, now)
  assert.deepEqual(r1, { ok: true, value: { on: true, onlineAmount: 500, cashAmount: 300, minSaving: 0, onSince: now.toISOString() } })
  const prev: ReferralSettings = { on: true, onlineAmount: 500, cashAmount: 300, minSaving: 0, onSince: '2026-12-01T00:00:00.000Z' }
  const r2 = parseReferralSettings({ on: true, onlineAmount: 700, cashAmount: 300 }, prev, now)
  assert.equal(r2.ok && r2.value.onSince, '2026-12-01T00:00:00.000Z')
  const r3 = parseReferralSettings({ on: false, onlineAmount: 700, cashAmount: 300 }, prev, now)
  assert.equal(r3.ok && r3.value.onSince, null)
})

test('the amount follows the referrer’s type', () => {
  const s: ReferralSettings = { on: true, onlineAmount: 500, cashAmount: 300, minSaving: 0, onSince: null }
  assert.equal(amountFor(s, 'online'), 500)
  assert.equal(amountFor(s, 'offline'), 300)
})

test('the smallest total saving before a bonus is paid: whole naira 0 to 100,000, kept when left out', () => {
  const r = parseReferralSettings({ on: true, onlineAmount: 500, cashAmount: 300, minSaving: 1000 }, off, now)
  assert.ok(r.ok && r.value.minSaving === 1000)
  for (const bad of [-1, 1.5, 100_001, '500']) {
    assert.deepEqual(parseReferralSettings({ on: false, onlineAmount: 0, cashAmount: 0, minSaving: bad }, off, now), { ok: false, error: 'Enter a smallest saving from ₦0 to ₦100,000.' })
  }
  const kept = parseReferralSettings({ on: false, onlineAmount: 0, cashAmount: 0 }, { ...off, minSaving: 700 }, now)
  assert.ok(kept.ok && kept.value.minSaving === 700)
})
