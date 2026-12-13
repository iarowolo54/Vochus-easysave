import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateCustomerDetails } from '../src/lib/customer-details'
import { customerPhotoCopy, type CustomerPhoto } from '../src/lib/photo-copy'

const PHOTO = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64')
const good = {
  address: '12 Allen Avenue, Ikeja', dob: '1990-05-01', gender: 'Female', country: 'NG', state: 'Lagos', lga: 'Ikeja',
  nokName: 'Ada Obi', nokRelation: 'Sibling', nokPhone: '08031234567', photoUrl: PHOTO, bvn: '',
}
const OWN = '08099998888'

test('the full saver details pass and come back cleaned', () => {
  const r = validateCustomerDetails(good, OWN)
  assert.ok(r.ok, r.ok ? '' : r.error)
  if (!r.ok) return
  assert.equal(r.value.state, 'Lagos')
  assert.equal(r.value.city, null)
  assert.equal(r.value.bvn, null)
  assert.equal(r.value.gender, 'Female')
})

test('each required detail is enforced, with the sign-up’s own messages', () => {
  const bad = (patch: Record<string, unknown>) => { const r = validateCustomerDetails({ ...good, ...patch }, OWN); return r.ok ? '' : r.error }
  assert.equal(bad({ address: '' }), 'Missing required fields')
  assert.equal(bad({ nokName: '' }), 'Missing required fields')
  assert.equal(bad({ address: 'Ikeja' }), 'Address must be at least 8 characters')
  assert.equal(bad({ nokPhone: OWN }), "Emergency contact's phone must be different from the customer's")
  assert.equal(bad({ photoUrl: '' }), 'Take a photo of your face to continue.')
  assert.match(bad({ gender: '' }), /Gender/)
  assert.match(bad({ lga: 'Not a place' }), /.+/)
  assert.equal(bad({ bvn: '123' }), 'BVN must be 11 digits')
  assert.match(bad({ dob: '' }), /.+/)
})

test('abroad: a town or city instead of state and local government', () => {
  const r = validateCustomerDetails({ ...good, country: 'GB', state: '', lga: '', city: 'London' }, OWN)
  assert.ok(r.ok)
  if (r.ok) { assert.equal(r.value.city, 'London'); assert.equal(r.value.state, null) }
})

test('a slim (Spin & Win) account is asked to finish its account, not nagged for a photo', () => {
  const base: CustomerPhoto = { status: 'missing', rejectReason: null, deadline: null, lastDay: null, phase: 'paused', canTakeOwn: true, agentName: 'Vochus' }
  const slim = customerPhotoCopy({ ...base, detailsPending: true })
  assert.ok(slim?.finish)
  assert.equal(slim?.camera, false)
  assert.match(slim!.title, /Finish your account/)
  assert.equal(customerPhotoCopy(base)?.finish, undefined)
})
