//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-format.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellText, changeText, naira, short, watDate, watTime } from '../src/lib/reports/format'

test('naira: whole naira without kobo, kobo only when present, minus sign for outflows', () => {
  assert.equal(naira(1240500), '₦1,240,500')
  assert.equal(naira(1240500.5), '₦1,240,500.50')
  assert.equal(naira(-9120500), '−₦9,120,500')
  assert.equal(naira(9120500, true), '−₦9,120,500')
  assert.equal(naira(0), '₦0')
  assert.equal(naira(-0), '₦0')
  assert.equal(naira(0.1 + 0.2), '₦0.30')
})

test('short naira for sentences', () => {
  assert.equal(short(23185500), '₦23.2m')
  assert.equal(short(1486000), '₦1.49m')
  assert.equal(short(910000), '₦910k')
  assert.equal(short(950), '₦950')
})

test('change text', () => {
  assert.equal(changeText(32480000, 29950000), '▲ 8.4%')
  assert.equal(changeText(74200, 81600), '▼ 9.1%')
  assert.equal(changeText(5, 0), '—')
  assert.equal(changeText(5, 5), '0.0%')
})

test('WAT date and time', () => {
  assert.equal(watTime(new Date('2026-12-03T06:02:00Z')), '07:02')
  assert.equal(watDate(new Date('2026-12-02T23:30:00Z')), '3 Dec')
})

test('cell text', () => {
  assert.equal(cellText({ t: 'text', v: 'Funmi Bello', sub: 'AGT-00014' }), 'Funmi Bello AGT-00014')
  assert.equal(cellText({ t: 'money', v: 1500 }), '₦1,500')
  assert.equal(cellText({ t: 'money', v: 1500, signed: true }), '−₦1,500')
  assert.equal(cellText({ t: 'int', v: 2582 }), '2,582')
  assert.equal(cellText({ t: 'pct', v: 0.084 }), '8.4%')
  assert.equal(cellText({ t: 'change', v: null }), '—')
  assert.equal(cellText({ t: 'change', v: -0.091 }), '▼ 9.1%')
  assert.equal(cellText({ t: 'bar', v: 0.5 }), '')
})
