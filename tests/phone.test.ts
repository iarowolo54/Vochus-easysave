import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePhoneInput, canonicalPhone, phoneForLookup, phoneLookupForms, isNigerianPhone, splitStoredPhone, formatPhoneForDisplay, normalizePhone } from '../src/lib/phone'
import { allCountries, PINNED_COUNTRIES } from '../src/lib/phone-countries'

test('Nigerian spellings all store as 0 + 10 digits', () => {
  for (const t of ['08091234567', '8091234567', '+2348091234567', '0809 123 4567'])
    assert.deepEqual(parsePhoneInput('NG', t), { stored: '08091234567', error: '' })
})
test("Nigerian wrong length keeps today's wording", () => {
  assert.equal(parsePhoneInput('NG', '080912').error, 'Phone numbers have 11 digits, like 08012345678.')
})
test('UK mobile stores as E.164', () => {
  assert.deepEqual(parsePhoneInput('GB', '07911 123456'), { stored: '+447911123456', error: '' })
  assert.deepEqual(parsePhoneInput('GB', '7911123456'), { stored: '+447911123456', error: '' })
})
test('a Nigerian number typed with the UK picked still stores as Nigerian', () => {
  assert.deepEqual(parsePhoneInput('GB', '+2348091234567'), { stored: '08091234567', error: '' })
})
test('invalid foreign number is refused', () => {
  assert.equal(parsePhoneInput('GB', '79111').stored, '')
  assert.notEqual(parsePhoneInput('GB', '79111').error, '')
})
test('empty input asks for a number', () => {
  assert.equal(parsePhoneInput('US', '').error, 'Enter your phone number.')
})
test('canonicalPhone accepts every stored spelling', () => {
  assert.equal(canonicalPhone('08091234567'), '08091234567')
  assert.equal(canonicalPhone('+2348091234567'), '08091234567')
  assert.equal(canonicalPhone('+44 7911 123456'), '+447911123456')
  assert.equal(canonicalPhone('12345'), null)
  assert.equal(canonicalPhone(''), null)
})
test('canonical forms: spellings of one number match, different countries do not', () => {
  assert.equal(canonicalPhone('+234 809 123 4567'), canonicalPhone('08091234567'))
  assert.notEqual(canonicalPhone('+447911123456'), canonicalPhone('07911123456'))
})
test('isNigerianPhone', () => {
  assert.equal(isNigerianPhone('08091234567'), true)
  assert.equal(isNigerianPhone('+447911123456'), false)
})
test('splitStoredPhone restores the country', () => {
  assert.deepEqual(splitStoredPhone('+447911123456'), { country: 'GB', national: '7911123456' })
  assert.deepEqual(splitStoredPhone('08091234567'), { country: 'NG', national: '08091234567' })
  assert.deepEqual(splitStoredPhone(''), { country: 'NG', national: '' })
})
test('display format', () => {
  assert.equal(formatPhoneForDisplay('08091234567'), '08091234567')
  assert.equal(formatPhoneForDisplay('+447911123456'), '+44 7911 123456')
})
test('normalizePhone unchanged', () => {
  assert.equal(normalizePhone('+2348091234567'), '08091234567')
})
test('country list: pinned first, NG first, every entry has a dial code', () => {
  const list = allCountries()
  assert.deepEqual(list.slice(0, PINNED_COUNTRIES.length).map(c => c.iso), ['NG', 'GB', 'US', 'CA', 'IE', 'AE', 'DE', 'ZA', 'GH'])
  assert.ok(list.length > 200)
  assert.ok(list.every(c => /^\d+$/.test(c.dial) && c.name))
  assert.equal(new Set(list.map(c => c.iso)).size, list.length)
})

test('phoneForLookup: canonical when valid, trimmed input otherwise (so a bad number is simply "no account")', () => {
  assert.equal(phoneForLookup(' +234 809 123 4567 '), '08091234567')
  assert.equal(phoneForLookup('+447911123456'), '+447911123456')
  assert.equal(phoneForLookup(' abc '), 'abc')
})

test('phoneLookupForms: canonical first, plus exactly what was typed (legacy +234 records still match)', () => {
  assert.deepEqual(phoneLookupForms(' +2348091234567 '), ['08091234567', '+2348091234567'])
  assert.deepEqual(phoneLookupForms('08091234567'), ['08091234567'])
  assert.deepEqual(phoneLookupForms('AGT-00001'), ['AGT-00001'])
})
