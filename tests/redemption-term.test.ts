// Unit test: a reopened plan's earlier, paid-out redemption must not block redeeming the new term.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inCurrentTerm } from '../src/lib/redemption-statuses'

test('a reopened plan only counts requests made since it was reopened', () => {
  const reopened = new Date('2026-11-08T07:04:30Z')
  assert.deepEqual(inCurrentTerm(reopened), { requestedAt: { gte: reopened } })
})

test('a plan never reopened counts every request', () => {
  assert.deepEqual(inCurrentTerm(null), {})
  assert.deepEqual(inCurrentTerm(undefined), {})
})
