import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BULK_DEFAULTS, getBulkSettings, parseBulkSettings } from '../src/lib/bulk-message-settings'

test('a good price and limit are accepted, price kept to 2 decimal places', () => {
  const r = parseBulkSettings({ smsPricePerPage: 2.8, emailDailyLimit: 300 })
  assert.deepEqual(r, { ok: true, value: { smsPricePerPage: 2.8, emailDailyLimit: 300 } })
  const r2 = parseBulkSettings({ smsPricePerPage: '3.456', emailDailyLimit: '500' })
  assert.deepEqual(r2, { ok: true, value: { smsPricePerPage: 3.46, emailDailyLimit: 500 } })
})

test('price must be from ₦0 to ₦100', () => {
  for (const p of [-1, 101, 'abc', null]) assert.equal(parseBulkSettings({ smsPricePerPage: p, emailDailyLimit: 300 }).ok, false, String(p))
  assert.equal(parseBulkSettings({ smsPricePerPage: 0, emailDailyLimit: 300 }).ok, true)
})

test('email daily limit is a whole number from 1 to 100,000', () => {
  for (const l of [0, 1.5, 100_001, 'x']) assert.equal(parseBulkSettings({ smsPricePerPage: 2, emailDailyLimit: l }).ok, false, String(l))
})

test('defaults when nothing is saved yet, and when the saved value is broken', async () => {
  assert.deepEqual(await getBulkSettings({ platformSetting: { findUnique: async () => null } } as never), BULK_DEFAULTS)
  assert.deepEqual(await getBulkSettings({ platformSetting: { findUnique: async () => ({ value: '{bad' }) } } as never), BULK_DEFAULTS)
  assert.deepEqual(BULK_DEFAULTS, { smsPricePerPage: 0, emailDailyLimit: 300 })
})
