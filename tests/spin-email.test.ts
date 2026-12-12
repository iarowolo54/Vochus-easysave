// Unit test: the Spin & Win claim email.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spinClaimEmail, spinDeadline } from '../src/lib/spin-email'

process.env.NEXTAUTH_URL = 'https://app.example.test'

const path = '/customer/enroll?spin=abc123'
// 20:30 UTC on Monday 14 December 2026 is 9:30 pm in Nigeria.
const heldUntil = new Date('2026-12-14T20:30:00Z')

test('subject names the prize in whole naira', () => {
  assert.equal(spinClaimEmail({ amount: 5000, path, heldUntil }).subject, 'Claim your ₦5,000 Spin & Win prize')
})

test('deadline is in Nigerian time, labelled for people abroad', () => {
  assert.equal(spinDeadline(heldUntil), 'Monday 14 December, 9:30 pm (Nigeria time)')
  const m = spinClaimEmail({ amount: 5000, path, heldUntil })
  assert.ok(m.html.includes('Monday 14 December, 9:30 pm'))
  assert.doesNotMatch(m.html, /Lagos|WAT/)
})

test('button links to the path, and the token appears nowhere else', () => {
  const m = spinClaimEmail({ amount: 5000, path, heldUntil })
  assert.ok(m.html.includes('https://app.example.test' + path))
  assert.match(m.html, /Sign up and claim/)
  const visible = m.html.replace(/<[^>]*>/g, '')
  assert.doesNotMatch(visible, /abc123/)
})

test('tells them to ignore it if they did not spin', () => {
  assert.match(spinClaimEmail({ amount: 5000, path, heldUntil }).html, /did not spin the wheel/)
})
