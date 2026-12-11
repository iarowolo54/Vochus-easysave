import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canText, channelsFor, estimate, fillPlaceholders, normalizePhone, parseBulkRequest, type Draft } from '../src/lib/bulk-audience'

const cust = (type: string, email: string | null, emailConfirmed: boolean) =>
  ({ kind: 'customer' as const, type, phone: '08030000000', email, emailConfirmed })

test('usual rule: cash SMS, online confirmed email, online unconfirmed SMS, agents SMS', () => {
  assert.deepEqual(channelsFor(cust('offline', null, false), 'usual'), ['sms'])
  assert.deepEqual(channelsFor(cust('online', 'a@b.ng', true), 'usual'), ['email'])
  assert.deepEqual(channelsFor(cust('online', 'a@b.ng', false), 'usual'), ['sms'])
  assert.deepEqual(channelsFor({ kind: 'agent', phone: '08030000009', email: 'x@y.ng', emailConfirmed: true }, 'usual'), ['sms'])
})

test('admin overrides: both, sms, email (only a confirmed email)', () => {
  assert.deepEqual(channelsFor(cust('online', 'a@b.ng', true), 'both'), ['sms', 'email'])
  assert.deepEqual(channelsFor(cust('online', 'a@b.ng', true), 'sms'), ['sms'])
  assert.deepEqual(channelsFor(cust('offline', 'a@b.ng', false), 'email'), [])
  assert.deepEqual(channelsFor(cust('offline', 'a@b.ng', true), 'email'), ['email'])
  assert.deepEqual(channelsFor({ ...cust('offline', null, false), phone: null }, 'sms'), [])
  assert.deepEqual(channelsFor({ ...cust('offline', null, false), phone: 'n/a' }, 'usual'), [], 'not a number')
})

test('placeholders are filled whatever the case or spacing', () => {
  assert.equal(fillPlaceholders('Hi {First Name}, code { referral code }.', { firstName: 'Ada', referralCode: 'K7MP3Q' }), 'Hi Ada, code K7MP3Q.')
  assert.equal(fillPlaceholders('Hi {first name}, your code {referral code} works.', { firstName: 'Ada', referralCode: null }), 'Hi Ada, your code works.')
})

const now = new Date('2026-12-07T12:00:00Z')
const base = { groups: ['cash'], channelMode: 'usual', smsText: 'Hello', emailSubject: 'Hi', emailBody: 'Hello', idemKey: 'abcd1234' }

test('a good request is narrowed; send now = null schedule', () => {
  const r = parseBulkRequest(base, now)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.value.scheduledAt, null)
  assert.deepEqual(r.value.filters.groups, ['cash'])
  assert.equal(r.value.filters.status, 'active')
})

test('schedule must be 5 minutes to 30 days ahead', () => {
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString()
  assert.equal(parseBulkRequest({ ...base, scheduledAt: at(4 * 60_000) }, now).ok, false)
  assert.equal(parseBulkRequest({ ...base, scheduledAt: at(31 * 86_400_000) }, now).ok, false)
  const ok = parseBulkRequest({ ...base, scheduledAt: at(10 * 60_000) }, now)
  assert.ok(ok.ok && ok.value.scheduledAt?.getTime() === now.getTime() + 600_000)
})

test('needs someone to send to, and the text for the channels in use', () => {
  const r1 = parseBulkRequest({ ...base, groups: [] }, now)
  assert.ok(!r1.ok && r1.errors.groups)
  const r2 = parseBulkRequest({ ...base, channelMode: 'sms', smsText: '' }, now)
  assert.ok(!r2.ok && r2.errors.smsText)
  const r3 = parseBulkRequest({ ...base, channelMode: 'email', emailSubject: ' ' }, now)
  assert.ok(!r3.ok && r3.errors.emailSubject)
  // usual mode for cash only can still use email (a cash customer never gets email under usual, but online can),
  // so usual needs both texts unless the group is cash/agents only
  const r4 = parseBulkRequest({ ...base, emailSubject: '', emailBody: '' }, now)
  assert.ok(r4.ok, 'cash-only usual send needs no email text')
  const r5 = parseBulkRequest({ ...base, groups: ['online'], emailSubject: '' }, now)
  assert.ok(!r5.ok && r5.errors.emailSubject)
  const r6 = parseBulkRequest({ ...base, smsText: 'x'.repeat(919) }, now)
  assert.ok(!r6.ok && r6.errors.smsText)
  const r7 = parseBulkRequest({ ...base, idemKey: 'x' }, now)
  assert.ok(!r7.ok)
})

test('picked people count even with no group', () => {
  const r = parseBulkRequest({ ...base, groups: [], pickedCustomerIds: ['c1'] }, now)
  assert.ok(r.ok)
})

const d = (channel: 'sms' | 'email', pages: number, personId = String(Math.random())): Draft =>
  ({ kind: 'customer', personId, displayId: 'CST-1', name: 'A', channel, to: 'x', body: 'b', pages })

test('estimate: pages and cost per recipient; empty audience is zero people', () => {
  assert.equal(estimate([], 3).people, 0)
  const e = estimate([d('sms', 1), d('sms', 1), d('sms', 2), d('email', 0)], 2.8)
  assert.deepEqual(e, { people: 4, sms: 3, email: 1, smsPages: 4, cost: 11.2 })
  // one person on both channels is one person, two messages
  assert.equal(estimate([d('sms', 1, 'same'), d('email', 0, 'same')], 2.8).people, 1)
})

test('the subject cannot hold placeholders', () => {
  const r = parseBulkRequest({ ...base, groups: ['online'], emailSubject: 'Hi {first name}' }, now)
  assert.ok(!r.ok && r.errors.emailSubject)
})

test('M2: one Nigerian number in any format is the same number', () => {
  for (const p of ['08031234567', '0803 123 4567', '+2348031234567', '2348031234567', '8031234567', '0803-123-4567']) assert.equal(normalizePhone(p), '08031234567', p)
  assert.equal(normalizePhone(''), '')
  assert.equal(normalizePhone('12345'), '12345')
})

test('M6: a subject with a line break is refused', () => {
  const r = parseBulkRequest({ ...base, groups: ['online'], emailSubject: 'Hello\nBcc: x@y.z' }, now)
  assert.ok(!r.ok && r.errors.emailSubject)
})

test('a number from abroad is never texted; usual mode emails them when the send has an email', () => {
  const abroad = { kind: 'agent' as const, phone: '+447911123456', email: 'a@b.uk', emailConfirmed: true }
  assert.deepEqual(channelsFor(abroad, 'usual'), [], 'no email written: nothing to send')
  assert.deepEqual(channelsFor(abroad, 'usual', true), ['email'])
  assert.deepEqual(channelsFor(abroad, 'sms'), [])
  assert.deepEqual(channelsFor(abroad, 'both'), ['email'])
  assert.deepEqual(channelsFor({ ...abroad, emailConfirmed: false }, 'usual', true), [])
  // a Nigerian number written the international way is still textable
  assert.deepEqual(channelsFor({ ...abroad, phone: '+2348030000000' }, 'usual', true), ['sms'])
  assert.equal(canText('+447911123456'), false)
  assert.equal(canText('2348030000000'), true)
  assert.equal(canText(null), false)
})

test('where: parsed, defaults to all, and an abroad send drops Nigerian places', () => {
  const base = { groups: ['agents'], channelMode: 'usual', smsText: 'Hi', emailSubject: 'Hi', emailBody: 'Hi', idemKey: 'abcdefgh-1234' }
  const now = new Date()
  const a = parseBulkRequest({ ...base, where: 'abroad', states: ['Lagos'], lgas: ['Ikeja'] }, now)
  assert.ok(a.ok)
  if (a.ok) { assert.equal(a.value.filters.where, 'abroad'); assert.deepEqual(a.value.filters.states, []); assert.deepEqual(a.value.filters.lgas, []) }
  const b = parseBulkRequest({ ...base, where: 'mars' }, now)
  assert.ok(b.ok && b.value.filters.where === 'all')
  // an abroad send needs the email written even in the usual mode
  const c = parseBulkRequest({ ...base, where: 'abroad', emailSubject: '', emailBody: '' }, now)
  assert.ok(!c.ok && 'emailBody' in c.errors)
})
