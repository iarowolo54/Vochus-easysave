// Staff editing the details of someone abroad: their +CC number must not block the edit (Dec 2026).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffProfile, CUSTOMER_PROFILE_FIELDS as F } from '../src/lib/profile-edit'

const cur = { phone: '+447911123456', nokPhone: '08020000000', address: 'Camden' }

test('an unchanged foreign number does not block another edit', () => {
  const r = diffProfile(F, cur, { phone: '+447911123456', address: 'Camden Town, London' }, { dobAs: 'date' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.ok && Object.keys(r.data), ['address'])
})

test('a foreign number typed with spaces counts as unchanged', () => {
  const r = diffProfile(F, cur, { phone: '+44 7911 123456' }, { dobAs: 'date' })
  assert.equal(r.ok && r.changes.length, 0)
})

test('staff can change to another valid foreign number, stored in the +CC form', () => {
  const r = diffProfile(F, cur, { phone: '+44 7400 123456' }, { dobAs: 'date' })
  assert.equal(r.ok && r.data.phone, '+447400123456')
})

test('Nigerian rules unchanged: 234… folds to 0…, a short number is refused', () => {
  const ng = { phone: '08091234567', nokPhone: '08020000000' }
  const a = diffProfile(F, ng, { phone: '2348091234568' }, { dobAs: 'date' })
  assert.equal(a.ok && a.data.phone, '08091234568')
  const b = diffProfile(F, ng, { phone: '0809123' }, { dobAs: 'date' })
  assert.equal(b.ok, false)
  assert.equal(!b.ok && b.error, 'Phone number: phone numbers have 11 digits.')
})

test('an invalid foreign number is refused', () => {
  const r = diffProfile(F, cur, { phone: '+44 79' }, { dobAs: 'date' })
  assert.equal(r.ok, false)
})
