// Unit tests: who gets the "no Agent of the Month" email, and the once-per-month marker for it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { noWinnerRecipients, noWinnerKey } from '../src/lib/agent-award-winner'

test('the no-winner email goes only to active agents with a confirmed email', () => {
  const agents = [
    { id: 'a', name: 'Ada', email: 'ada@x.test', emailVerified: true, status: 'Active' },
    { id: 'b', name: 'Bisi', email: 'bisi@x.test', emailVerified: false, status: 'Active' },
    { id: 'c', name: 'Chidi', email: null, emailVerified: true, status: 'Active' },
    { id: 'd', name: 'Dayo', email: 'dayo@x.test', emailVerified: true, status: 'Suspended' },
  ]
  assert.deepEqual(noWinnerRecipients(agents).map(a => a.id), ['a'])
})

test('the once-per-month marker is keyed on the month', () => {
  assert.equal(noWinnerKey('2026-10'), 'agentAward:noWinner:2026-10')
})
