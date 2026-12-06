//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-bonus-owed.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bonusOwedAt } from '../src/lib/reports/bonus-owed'
import { buildPeriod } from '../src/lib/reports/build-period'
import { allBlocks, findTable, moneyOf } from './helpers/report-blocks'
import { fixture } from './helpers/report-fixture'

const at = (s: string) => new Date(s)
const owner = new Map([['c1', 'a1'], ['c2', 'a2']])
const entries = [
  { customerId: 'c1', at: at('2026-11-02T10:00:00Z'), balanceAfter: 1000 }, // bonus earned
  { customerId: 'c1', at: at('2026-11-10T10:00:00Z'), balanceAfter: 400 },  // ₦600 asked to a bank
  { customerId: 'c2', at: at('2026-11-05T10:00:00Z'), balanceAfter: 600 },
  { customerId: 'c2', at: at('2026-11-20T10:00:00Z'), balanceAfter: 0 },    // paid out in cash
]
const withdrawals = [{ customerId: 'c1', amount: 600, requestedAt: at('2026-11-10T10:00:00Z'), decidedAt: at('2026-11-15T10:00:00Z') }]

test('owed = each customer’s last bonus balance before the moment, plus bank withdrawals not yet paid then', () => {
  // 12 Nov: c1 has 400 left and 600 waiting at the bank desk; c2 has 600
  assert.deepEqual(bonusOwedAt(entries, withdrawals, at('2026-11-12T00:00:00Z'), owner), { total: 1600, byAgent: new Map([['a1', 1000], ['a2', 600]]) })
  // 30 Nov: withdrawal paid, c2 paid out
  assert.deepEqual(bonusOwedAt(entries, withdrawals, at('2026-11-30T00:00:00Z'), owner), { total: 400, byAgent: new Map([['a1', 400]]) })
  // before anything happened
  assert.deepEqual(bonusOwedAt(entries, withdrawals, at('2026-11-01T00:00:00Z'), owner), { total: 0, byAgent: new Map() })
})

test('a withdrawal still waiting counts until it is decided', () => {
  const waiting = [{ ...withdrawals[0], decidedAt: null }]
  assert.equal(bonusOwedAt(entries, waiting, at('2026-12-01T00:00:00Z'), owner).total, 1000)
})

test('period report: a Referral bonuses table only when something was owed', () => {
  assert.equal(allBlocks(buildPeriod(fixture())).some((b) => b.k === 'table' && b.title === 'Referral bonuses owed to customers'), false)
  const rows = { ...fixture(), bonusOwed: { start: { total: 200, byAgent: new Map([['a1', 200]]) }, end: { total: 1600, byAgent: new Map([['a1', 1000], ['a2', 600]]) } } }
  const tb = findTable(buildPeriod(rows), 'Referral bonuses owed to customers')
  assert.deepEqual(tb.rows.map((r) => moneyOf(r[1])), [200, 1600])
  const scoped = findTable(buildPeriod({ ...rows, scopeAgentId: 'a2' }), 'Referral bonuses owed to customers')
  assert.deepEqual(scoped.rows.map((r) => moneyOf(r[1])), [0, 600])
})

import { renderPdf } from '../src/lib/reports/pdf'
import { renderXlsx } from '../src/lib/reports/xlsx'

test('the PDF and Excel files still build with the table in', async () => {
  const rows = { ...fixture(), bonusOwed: { start: { total: 0, byAgent: new Map() }, end: { total: 1600, byAgent: new Map([['a1', 1600]]) } } }
  const m = buildPeriod(rows)
  const meta = { reportNo: 'RPT-TEST-0001', generatedBy: 'Test Admin', generatedAt: new Date('2026-12-05T08:00:00Z') }
  assert.ok((await renderPdf(m, meta)).length > 1000)
  assert.ok((await renderXlsx(m, meta)).length > 1000)
})
