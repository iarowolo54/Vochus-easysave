import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeGsmSafe, smsPages, unicodeCulprits } from '../src/lib/sms-pages'

test('plain text: 160 fits one page, then 153 per page', () => {
  assert.deepEqual(smsPages('a'.repeat(160)), { chars: 160, pages: 1, unicode: false })
  assert.equal(smsPages('a'.repeat(161)).pages, 2)
  assert.equal(smsPages('a'.repeat(306)).pages, 2)
  assert.equal(smsPages('a'.repeat(307)).pages, 3)
  assert.equal(smsPages('').pages, 0)
})

test('one naira sign makes it Unicode: 70, then 67 per page', () => {
  assert.deepEqual(smsPages('₦' + 'a'.repeat(69)), { chars: 70, pages: 1, unicode: true })
  assert.equal(smsPages('₦' + 'a'.repeat(70)).pages, 2)
  assert.equal(smsPages('₦' + 'a'.repeat(133)).pages, 2)
  assert.equal(smsPages('₦' + 'a'.repeat(134)).pages, 3)
})

test('extended characters like { count twice', () => {
  assert.deepEqual(smsPages('{'.repeat(80)), { chars: 160, pages: 1, unicode: false })
  assert.equal(smsPages('{'.repeat(81)).pages, 2)
})

test('the 2026-12-07 promo: sent version is 1 page, the original 3', () => {
  const sent = 'Vochus Easy Save: Your referral code is K7MP3Q. Refer a friend, earn N500 when they register with your agent and make their first savings. Share it today!'
  assert.deepEqual(smsPages(sent), { chars: 154, pages: 1, unicode: false })
  const original = '🎉 Vochus Easy Save Promo! Your referral code is K7MP3Q. Refer a friend and earn ₦500 when they register through your agent and make their first savings. Share your code and earn today!'
  const r = smsPages(original)
  assert.equal(r.unicode, true)
  assert.equal(r.pages, 3)
})

test('names the characters that force Unicode, once each, in order', () => {
  assert.deepEqual(unicodeCulprits('Hi 🎉 ₦500 “x” ₦'), ['🎉', '₦', '“', '”'])
  assert.deepEqual(unicodeCulprits('plain text {ok}'), [])
})

test('the one-tap fix makes plain text', () => {
  const fixed = makeGsmSafe('🎉 Earn ₦500 – it’s “free”…')
  assert.equal(fixed, 'Earn N500 - it\'s "free"...', 'no space left where the emoji was')
  assert.equal(makeGsmSafe('Hi 🎉 there'), 'Hi there')
  assert.equal(smsPages(fixed).unicode, false)
})

test('pages are counted per recipient: a long name can add a page', () => {
  const template = 'Vochus Easy Save: Hi NAME, your referral code is K7MP3Q. Refer a friend, earn N500 when they register with your agent and make their first savings.'
  assert.equal(smsPages(template.replace('NAME', 'Ada')).pages, 1)
  assert.equal(smsPages(template.replace('NAME', 'Oluwaseyifunmi Adebayo-Ogunleye')).pages, 2)
})

test('M7: a two-part character never splits across pages', () => {
  // 306 plain septets would be 2 pages, but the { (2 septets) can't straddle the 153 boundary
  assert.equal(smsPages('a'.repeat(152) + '{' + 'a'.repeat(152)).pages, 3)
  assert.equal(smsPages('a'.repeat(151) + '{' + 'a'.repeat(153)).pages, 2)
  // an emoji (2 UTF-16 units) can't straddle a 67-unit Unicode page boundary
  assert.equal(smsPages('a'.repeat(66) + '😀' + 'a'.repeat(66)).pages, 3)
  assert.equal(smsPages('a'.repeat(65) + '😀' + 'a'.repeat(67)).pages, 2)
})
