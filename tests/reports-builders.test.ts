//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-builders.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPeriod } from '../src/lib/reports/build-period'
import { buildRedemption } from '../src/lib/reports/build-redemption'
import { buildAgent } from '../src/lib/reports/build-agent'
import { buildPerformance, rankAgents } from '../src/lib/reports/build-performance'
import { buildDaily } from '../src/lib/reports/build-daily'
import { dayKeysOf, rangeOf } from '../src/lib/reports/period'
import { behindDaysOf } from '../src/lib/reports/rows'
import { allBlocks, findTable, moneyOf, tiles } from './helpers/report-blocks'
import { emptyFixture, fixture } from './helpers/report-fixture'

const cellText = (c: { t: string; v?: unknown }) => (c.t === 'text' ? String(c.v) : '')

test('period: money in and out — cash + online = total on every row, last row is the sum of the rows', () => {
  const tb = findTable(buildPeriod(fixture()), 'Money in and out')
  for (const r of [...tb.rows, tb.total!]) assert.equal(moneyOf(r[1]) + moneyOf(r[2]), moneyOf(r[3]), cellText(r[0]))
  assert.deepEqual(tb.rows.map((r) => moneyOf(r[3])), [35800, -1510, 0, -3000])
  assert.equal(moneyOf(tb.total![3]), 31290)
})

test('period: tiles, title and comparison', () => {
  const m = buildPeriod(fixture())
  assert.equal(m.title, 'Monthly report')
  assert.equal(m.period, 'November 2026')
  const t = tiles(m)
  assert.equal(t.hero.value, '₦35,800')
  assert.equal(t.hero.note, '▲ 19.3% on October 2026 (₦30,000)')
  assert.equal(t.tiles[1].value, '₦41,000 (rebuilt)')
  assert.ok(m.footnotes.some((f) => f.startsWith('Rebuilt from transactions')))
  assert.equal(buildPeriod(fixture(rangeOf('2026-11-23', '2026-11-29'))).title, 'Weekly report')
  assert.equal(buildPeriod(fixture(rangeOf('2026-11-02', '2026-11-12'))).title, 'Period report')
})

test('period: one bar a day, Sundays pale, the busiest day marked', () => {
  const b = allBlocks(buildPeriod(fixture())).find((x) => x.k === 'bars')
  assert.ok(b && b.k === 'bars')
  assert.equal(b.bars.length, 30)
  assert.equal(b.bars[0].tone, 'pale') // Sun 1 Nov
  assert.equal(b.bars[1].tone, 'peak') // Mon 2 Nov: 23,500
  assert.equal(b.bars[1].v, 23500)
  assert.equal(Math.round(b.average), Math.round(35800 / 30))
})

test('period: savers and plans, and income from the ledger', () => {
  const m = buildPeriod(fixture())
  const sp = findTable(m, 'Savers and plans')
  assert.deepEqual(sp.rows.map((r) => [cellText(r[0]), r[1].t === 'int' ? r[1].v : null]), [
    ['Active savers at the end', 3], ['New savers', 2], ['Plans opened', 1], ['Plans matured', 1], ['Redeemed early', 1], ['Savers behind now', 1],
  ])
  const inc = findTable(m, 'Income')
  assert.deepEqual(inc.rows.map((r) => moneyOf(r[1])), [1200, 60, 500, 340, 50])
  assert.deepEqual(inc.rows.map((r) => moneyOf(r[2])), [900, 0, 0, 0, 0])
})

test('redemption: matured + early = total; cash + bank = total; platform + agents = fees', () => {
  const m = buildRedemption(fixture())
  const me = findTable(m, 'Matured vs early')
  assert.deepEqual(me.total!.slice(1).map(moneyOf), [2, 3000, 100, 2900])
  const how = findTable(m, 'How it was paid')
  assert.equal(moneyOf(how.rows[0][2]) + moneyOf(how.rows[1][2]), moneyOf(how.total![2]))
  const fees = findTable(m, 'Early-redemption fees')
  assert.deepEqual(fees.rows.map((r) => moneyOf(r[1])), [100, 60, 40])
  const t = tiles(m)
  assert.equal(t.hero.value, '₦2,900')
  assert.equal(t.tiles[0].value, '₦800')
  assert.equal(t.tiles[1].value, '1 request')
})

test('redemption: by agent sorted by amount; every redemption in the period listed', () => {
  const m = buildRedemption(fixture())
  const ba = findTable(m, 'By agent')
  assert.deepEqual(ba.rows.map((r) => cellText(r[0])), ['Adebayo Okafor', 'Funmi Bello'])
  assert.deepEqual(ba.total!.slice(1).map(moneyOf), [2, 2900, 1, 1])
  assert.deepEqual(findTable(m, 'Every redemption').rows.map((r) => cellText(r[1])), ['R1', 'R2', 'R4', 'R3'])
})

test('rankAgents: by amount collected, then new savers, then code', () => {
  const r = rankAgents(fixture())
  assert.deepEqual(r.map((x) => [x.agentId, x.collected, x.newSavers, x.savers, x.behind, x.daysWorked, x.commission]), [
    ['a2', 32000, 1, 2, 1, 2, 40],
    ['a1', 3800, 1, 1, 0, 3, 300],
  ])
  const f = fixture()
  f.deposits = []
  assert.deepEqual(rankAgents(f).map((x) => x.agentId), ['a1', 'a2'])
})

test('the same figure agrees across reports', () => {
  const f = fixture()
  const perf = findTable(buildPerformance(f), 'Ranked by amount collected')
  const collected = perf.rows.reduce((s, r) => s + moneyOf(r[3]), 0)
  assert.equal(collected, moneyOf(findTable(buildPeriod(f), 'Money in and out').rows[0][3]))
  const dailySum = dayKeysOf(f.range).reduce((s, k) => s + moneyOf(findTable(buildDaily(fixture(rangeOf(k, k))), 'How the money came in').total![2]), 0)
  assert.equal(dailySum, collected)
  assert.equal(moneyOf(perf.total![3]), collected)
})

test('performance: one page per agent after the ranking', () => {
  const m = buildPerformance(fixture())
  assert.equal(m.blocks.filter((b) => b.k === 'pageBreak').length, 2)
  assert.equal(m.blocks.filter((b) => b.k === 'profile').length, 2)
})

test('agent report covers only that agent’s savers, with their rank', () => {
  const f = { ...fixture(), scopeAgentId: 'a1' }
  const m = buildAgent(f, 'a1')
  assert.equal(m.scope, 'Funmi Bello, AGT-1')
  const prof = m.blocks.find((b) => b.k === 'profile')
  assert.ok(prof && prof.k === 'profile' && prof.rank === '2nd of 2')
  assert.deepEqual(findTable(m, 'Customers').rows.map((r) => cellText(r[0])), ['Bisi Adeyemi'])
  assert.deepEqual(findTable(m, 'Every deposit').rows.map((r) => cellText(r[1])), ['D1', 'D2', 'D6'])
  assert.equal(tiles(m).hero.value, '₦3,800')
  const money = findTable(m, 'Money')
  assert.deepEqual(money.rows.map((r) => moneyOf(r[1])), [3800, 0, 1000, 300, 250, 18750])
})

test('empty period renders every report with dashes, not errors', () => {
  const e = emptyFixture(rangeOf('2026-11-01', '2026-11-30'))
  for (const m of [buildPeriod(e), buildRedemption(e), buildPerformance(e), buildAgent({ ...e, scopeAgentId: 'a1' }, 'a1')]) {
    assert.ok(m.blocks.length > 0)
    assert.ok(m.finding.length > 0)
  }
  assert.match(tiles(buildPeriod(e)).hero.note, /—/)
  assert.equal(findTable(buildRedemption(e), 'Every redemption').empty, 'No redemptions in this period')
})

test('behind: daily after 3 days, weekly after 10, flexible never', () => {
  const base = { status: 'Active', startDate: new Date('2026-10-01'), maturityDate: new Date('2027-10-01') }
  const asOf = new Date('2026-11-30T12:00:00Z')
  assert.equal(behindDaysOf({ ...base, cadence: 'daily', lastDeposit: new Date('2026-11-27T12:00:00Z') }, asOf).behind, true)
  assert.equal(behindDaysOf({ ...base, cadence: 'daily', lastDeposit: new Date('2026-11-28T12:00:00Z') }, asOf).behind, false)
  assert.equal(behindDaysOf({ ...base, cadence: 'weekly', lastDeposit: new Date('2026-11-20T12:00:00Z') }, asOf).behind, true)
  assert.equal(behindDaysOf({ ...base, cadence: 'weekly', lastDeposit: new Date('2026-11-22T12:00:00Z') }, asOf).behind, false)
  assert.equal(behindDaysOf({ ...base, cadence: 'flexible', lastDeposit: null }, asOf).behind, false)
})
