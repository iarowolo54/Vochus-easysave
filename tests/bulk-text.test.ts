import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SAMPLE_FIRST_NAME, typicalSms } from '../src/lib/bulk-text'

const template = 'Hi {First Name}, your referral code is {Referral Code}. Refer a friend who registers through your agent and makes their first savings to earn N500. Share your code and start earning today!'

test('the counter counts a filled-in message, not the placeholders (2026-12-07: KudiSMS 172, we showed 193)', () => {
  const r = typicalSms(template)
  // KudiSMS billed "Hi Tunde, … J74UUM. …" as 172 characters, 2 pages. A sample name one letter longer gives 173.
  assert.equal(SAMPLE_FIRST_NAME.length, 6)
  assert.equal(r.chars, 173)
  assert.equal(r.pages, 2)
  assert.equal(r.unicode, false)
})

test('no placeholders: counted as typed', () => {
  assert.deepEqual(typicalSms('Office closed on Friday.'), { chars: 24, pages: 1, unicode: false })
})

test('braces that are not placeholders still count as two', () => {
  assert.equal(typicalSms('{x}').chars, 5)
})
