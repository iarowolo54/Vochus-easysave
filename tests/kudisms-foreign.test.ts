// Texts only ever go to Nigerian numbers: people abroad are reached by email (owner's decision, Dec 2026).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sendSMS } from '../src/lib/kudisms'

let calls = 0
globalThis.fetch = (async () => { calls++; return new Response('{}') }) as typeof fetch

test('a foreign number is refused without contacting the gateway', async () => {
  const r = await sendSMS('+447911123456', 'hi')
  assert.equal(r.success, false)
  assert.equal(calls, 0)
})

test('a Nigerian number still goes through (dev mode short-circuits)', async () => {
  assert.equal((await sendSMS('08091234567', 'hi')).success, true)
  assert.equal((await sendSMS('+2348091234567', 'hi')).success, true)
})
