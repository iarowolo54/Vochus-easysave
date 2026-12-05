//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-daily.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildDaily } from '../src/lib/reports/build-daily'
import { rangeOf } from '../src/lib/reports/period'
import { findTable, moneyOf, tiles } from './helpers/report-blocks'
import { emptyFixture, fixture } from './helpers/report-fixture'

const mon = () => buildDaily(fixture(rangeOf('2026-11-02', '2026-11-02')))
const tue = () => buildDaily(fixture(rangeOf('2026-11-03', '2026-11-03')))

test('hero is every deposit of the day, compared with the day before, split cash / online', () => {
  const t = tiles(mon())
  assert.equal(t.hero.value, '₦23,500')
  assert.match(t.hero.note, /^3 deposits · ▲ 2250\.0% on Sunday$/)
  assert.deepEqual(t.split, { cash: 15, online: 85 })
  assert.deepEqual(t.tiles.map((x) => [x.label, x.value]), [['Cash savers', '₦3,500'], ['Online savers', '₦20,000']])
})

test('how the money came in adds up to the total', () => {
  const tb = findTable(mon(), 'How the money came in')
  const sumRows = tb.rows.reduce((s, r) => s + moneyOf(r[2]), 0)
  assert.equal(sumRows, 23500)
  assert.equal(moneyOf(tb.total![2]), 23500)
})

test('where it went: fees + registration fees from savings + net into plans = total', () => {
  const tb = findTable(mon(), 'Where it went')
  assert.deepEqual(tb.rows.map((r) => moneyOf(r[1])), [1500, 0, 22000])
  assert.equal(moneyOf(tb.total![1]), 23500)
})

test('by agent is sorted by total and its total row is the day’s total', () => {
  const tb = findTable(mon(), 'By agent')
  assert.deepEqual(tb.rows.map((r) => r[0].t === 'text' && r[0].v), ['Adebayo Okafor', 'Funmi Bello'])
  assert.equal(moneyOf(tb.total![5]), 23500)
  assert.equal(tb.continues, true)
})

test('an agent paying for an online saver counts once, as online, under the saver’s agent', () => {
  const m = tue()
  const methods = findTable(m, 'How the money came in')
  const agentPaid = methods.rows.find((r) => r[0].t === 'text' && r[0].v === 'Agent paid for online saver')!
  assert.equal(moneyOf(agentPaid[2]), 5000)
  const byAgent = findTable(m, 'By agent')
  assert.equal(byAgent.rows.length, 1)
  assert.deepEqual([moneyOf(byAgent.rows[0][1]), moneyOf(byAgent.rows[0][2])], [7000, 5000]) // a2: cash, online
})

test('every deposit is listed in time order', () => {
  const tb = findTable(mon(), 'Every deposit')
  assert.deepEqual(tb.rows.map((r) => r[1].t === 'text' && r[1].v), ['D1', 'D2', 'D3'])
  assert.equal(tb.continues, true)
})

test('a day with nothing in it still renders', () => {
  const m = buildDaily(emptyFixture())
  assert.equal(tiles(m).hero.value, '₦0')
  assert.equal(tiles(m).split, undefined)
  assert.match(tiles(m).hero.note, /—/)
  assert.equal(findTable(m, 'Every deposit').rows.length, 0)
  assert.equal(findTable(m, 'Every deposit').empty, 'No deposits on this day')
  assert.equal(m.finding.map((r) => r.text).join(''), 'No deposits were recorded on this day.')
})

test('finding names the total and the cash share', () => {
  const f = mon().finding.map((r) => r.text).join('')
  assert.equal(f, '₦23,500 came in from 3 deposits, 2250% more than Sunday. Cash savers brought 15% of it.')
  assert.equal(mon().title, 'Daily deposit report')
  assert.equal(mon().period, 'Monday, 2 November 2026')
  assert.equal(mon().scope, 'All agents')
})
