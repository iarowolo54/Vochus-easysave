import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deviceKeys, ipNetwork, lookbackSince, parseDeviceHeader } from '../src/lib/spin-device'
import { SPIN_BLOCK_REASON } from '../src/lib/spin'

const ID = 'AbCdEfGhIjKlMnOpQrStUv'
const FP = 'a'.repeat(64)

test('ipNetwork keeps the first 3 parts of IPv4 and the first 4 of IPv6', () => {
  assert.equal(ipNetwork('102.89.34.7'), '102.89.34')
  assert.equal(ipNetwork('::ffff:102.89.34.7'), '102.89.34')
  assert.equal(ipNetwork('2c0f:f5c0:440:1a2b:9:8:7:6'), '2c0f:f5c0:440:1a2b')
  assert.equal(ipNetwork(''), 'unknown')
})

test('parseDeviceHeader needs a well-formed stored id; a bad fingerprint is dropped, not fatal', () => {
  assert.equal(parseDeviceHeader(null), null)
  assert.equal(parseDeviceHeader('short.' + FP), null)
  assert.equal(parseDeviceHeader('bad id with spaces!!.' + FP), null)
  assert.deepEqual(parseDeviceHeader(`${ID}.${FP}`), { localId: ID, fp: FP })
  assert.deepEqual(parseDeviceHeader(`${ID}.`), { localId: ID, fp: null })
  assert.deepEqual(parseDeviceHeader(`${ID}.NOTHEX`), { localId: ID, fp: null })
})

test('deviceKeys hashes, never stores raw values, and ties the fingerprint to the network', () => {
  const a = deviceKeys(`${ID}.${FP}`, '102.89.34.7')!
  assert.match(a.localKey, /^[a-f0-9]{64}$/)
  assert.ok(!a.localKey.includes(ID))
  // Same phone, same network (a private window): same keys.
  assert.deepEqual(deviceKeys(`${ID}.${FP}`, '102.89.34.200'), a)
  // Same fingerprint on another network (an identical phone elsewhere): a different fingerprint key.
  const elsewhere = deviceKeys(`OtherStoredId1234567.${FP}`, '41.190.2.5')!
  assert.notEqual(elsewhere.fpKey, a.fpKey)
  assert.notEqual(elsewhere.localKey, a.localKey)
  assert.equal(deviceKeys(`${ID}.`, '1.2.3.4')!.fpKey, null)
  assert.equal(deviceKeys(null, '1.2.3.4'), null)
})

test('lookbackSince starts after an unblock when that is later than the window', () => {
  const now = new Date('2026-12-12T12:00:00Z')
  assert.deepEqual(lookbackSince(now, 30, null), new Date('2026-11-12T12:00:00Z'))
  const lift = new Date('2026-12-10T08:00:00Z')
  assert.deepEqual(lookbackSince(now, 30, lift), lift)
  assert.deepEqual(lookbackSince(now, 30, new Date('2026-01-01T00:00:00Z')), new Date('2026-11-12T12:00:00Z'))
})

test('every block reason has words for staff', () => {
  for (const r of ['repeat_device', 'email_tries', 'bank_shared'] as const) assert.ok(SPIN_BLOCK_REASON[r].length > 10)
})
