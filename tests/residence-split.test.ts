// Analytics: how many online customers / agents live in Nigeria and how many abroad, by country (Dec 2026).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { residenceSplit } from '../src/lib/residence'

test('splits Nigeria from abroad and lists countries largest first', () => {
  const r = residenceSplit([{ country: 'NG', count: 40 }, { country: 'US', count: 2 }, { country: 'GB', count: 5 }])
  assert.deepEqual(r, {
    total: 47, nigeria: 40, abroad: 7,
    countries: [{ iso: 'GB', name: 'United Kingdom', count: 5 }, { iso: 'US', name: 'United States', count: 2 }],
  })
})

test('ties are ordered by country name; empty input is all zero', () => {
  assert.deepEqual(residenceSplit([{ country: 'US', count: 1 }, { country: 'CA', count: 1 }]).countries.map(c => c.iso), ['CA', 'US'])
  assert.deepEqual(residenceSplit([]), { total: 0, nigeria: 0, abroad: 0, countries: [] })
})

test('a blank country counts as Nigeria', () => {
  assert.equal(residenceSplit([{ country: '', count: 3 }]).nigeria, 3)
})
