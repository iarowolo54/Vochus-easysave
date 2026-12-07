// Unit test: the office's free-text announcement email.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bulkMessageEmail } from '../src/lib/bulk-message-email'

const base = { subject: 'Holiday hours', body: 'Hello there', firstName: 'Ada', audience: 'customer' as const }

test('script in the body is escaped, never raw', () => {
  const m = bulkMessageEmail({ ...base, body: '<script>alert(1)</script>' })
  assert.doesNotMatch(m.html, /<script>alert/)
  assert.ok(m.html.includes('&#60;script&#62;alert(1)&#60;/script&#62;'))
})

test('blank line makes a new paragraph, single newline a line break', () => {
  const m = bulkMessageEmail({ ...base, body: 'First one\n\nSecond one\nsame paragraph' })
  assert.equal(m.html.match(/class="body msg-p"/g)?.length, 2)
  assert.match(m.html, /Second one<br>same paragraph/)
})

test('first name appears in the greeting', () => {
  assert.match(bulkMessageEmail(base).html, /Hi Ada,/)
  assert.match(bulkMessageEmail({ ...base, firstName: '' }).html, /Hello,/)
})

test('subject is returned trimmed and otherwise unchanged', () => {
  assert.equal(bulkMessageEmail({ ...base, subject: '  Holiday <hours> & more  ' }).subject, 'Holiday <hours> & more')
})
