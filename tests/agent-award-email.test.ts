// Unit test: the Agent of the Month congratulations email.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { winnerEmail } from '../src/lib/agent-award-email'

test('winner email names the month, the count and the agent', () => {
  const m = winnerEmail({ name: 'Ilori Olawunmi', period: '2026-10', count: 20 })
  assert.match(m.subject, /Agent of the Month/)
  assert.match(m.subject, /October 2026/)
  assert.match(m.html, /Ilori/)
  assert.match(m.html, />20</)
  assert.match(m.html, /attached/i)
})

test('winner email escapes the name', () => {
  const m = winnerEmail({ name: '<b>x</b>', period: '2026-10', count: 3 })
  assert.doesNotMatch(m.html, /<b>x<\/b>/)
})
