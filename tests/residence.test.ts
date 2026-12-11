// Where someone lives: Nigeria uses state + LGA (as before); anywhere else uses a town or city (Dec 2026).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateResidence, residenceLine, countryName } from '../src/lib/residence'

test('Nigeria: state and LGA rules unchanged, no city kept', () => {
  assert.deepEqual(validateResidence({ country: 'NG', state: 'Lagos', lga: 'Ikeja', city: 'ignored' }),
    { ok: true, value: { country: 'NG', state: 'Lagos', lga: 'Ikeja', city: null } })
  assert.equal(validateResidence({ country: 'NG', state: 'Lagos', lga: 'Nsukka' }).ok, false)
})

test('a missing country means Nigeria (older app versions send none)', () => {
  const r = validateResidence({ state: 'Lagos', lga: 'Ikeja' })
  assert.equal(r.ok && r.value.country, 'NG')
})

test('abroad: town or city required, state and LGA dropped', () => {
  assert.deepEqual(validateResidence({ country: 'gb', city: '  London ', state: 'Lagos', lga: 'Ikeja' }),
    { ok: true, value: { country: 'GB', state: null, lga: null, city: 'London' } })
  const r = validateResidence({ country: 'GB', city: ' ' })
  assert.equal(r.ok, false)
  assert.equal(!r.ok && r.error, 'Enter your town or city.')
})

test('abroad: city length is bounded and the country must be real', () => {
  assert.equal(validateResidence({ country: 'GB', city: 'x'.repeat(81) }).ok, false)
  assert.equal(validateResidence({ country: 'ZZ', city: 'Nowhere' }).ok, false)
})

test('residenceLine and countryName', () => {
  assert.equal(countryName('GB'), 'United Kingdom')
  assert.equal(residenceLine({ country: 'NG', state: 'Lagos', lga: 'Ikeja', city: null }), 'Ikeja, Lagos')
  assert.equal(residenceLine({ country: 'GB', state: null, lga: null, city: 'London' }), 'London, United Kingdom')
  assert.equal(residenceLine({ country: 'NG', state: null, lga: null, city: null }), '')
})

test('livesAbroad and matchesWhere: a missing country is Nigeria', async () => {
  const { livesAbroad, matchesWhere } = await import('../src/lib/residence')
  assert.equal(livesAbroad(null), false)
  assert.equal(livesAbroad('NG'), false)
  assert.equal(livesAbroad('GB'), true)
  assert.equal(matchesWhere(undefined, 'nigeria'), true)
  assert.equal(matchesWhere('GB', 'nigeria'), false)
  assert.equal(matchesWhere('GB', 'abroad'), true)
  assert.equal(matchesWhere('NG', 'all'), true)
})
