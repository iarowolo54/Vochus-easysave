// Unit test: the Agent of the Month congratulations email.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { winnerEmail, WINNER_PICTURE_CID } from '../src/lib/agent-award-email'
import { renderEmail } from '../src/lib/email-template'

test('winner email names the month, the count and the agent', () => {
  const m = winnerEmail({ name: 'Ilori Olawunmi', period: '2026-10', count: 20 })
  assert.match(m.subject, /Agent of the Month/)
  assert.match(m.subject, /October 2026/)
  assert.match(m.html, /Ilori/)
  assert.match(m.html, /20 of your customers started saving/)
  assert.match(m.html, /attached/i)
})

test('winner email escapes the name', () => {
  const m = winnerEmail({ name: '<b>x</b>', period: '2026-10', count: 3 })
  assert.doesNotMatch(m.html, /<b>x<\/b>/)
})

test('winner email shows the picture inline by its cid, with alt text', () => {
  const m = winnerEmail({ name: 'Ilori Olawunmi', period: '2026-10', count: 20 })
  assert.ok(m.html.includes(`src="cid:${WINNER_PICTURE_CID}"`))
  assert.match(m.html, /alt="Star Achiever, Ilori[^"]*, October 2026"/)
})

test('winner email picture source can be overridden for a preview, and is escaped', () => {
  const m = winnerEmail({ name: 'A', period: '2026-10', count: 1, pictureSrc: 'x"><script>' })
  assert.doesNotMatch(m.html, /<script>/)
})

test('winner email has a preheader and no button', () => {
  const m = winnerEmail({ name: 'Ilori', period: '2026-10', count: 20 })
  assert.match(m.html, /display:none[^>]*>You brought in more new savers/)
  assert.doesNotMatch(m.html, /class="btn"/)
})

test('the template without an image renders no picture', () => {
  const base = { subject: 's', preheader: 'p', tone: 'success' as const, statusLabel: '', heading: 'h', rows: [] }
  assert.ok(!renderEmail(base).includes('height:auto'))
})
