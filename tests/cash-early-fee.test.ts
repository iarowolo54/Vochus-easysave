// Unit tests for the cash early redemption fee (src/lib/cash-early-fee.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cashEarlyFeeOn, parseCashEarlyFee, paysCashEarlyFee } from '../src/lib/cash-early-fee'

const end = new Date('2026-12-31T23:00:00Z')
const before = new Date('2026-12-01T10:00:00Z')
const after = new Date('2027-01-02T10:00:00Z')
const rate = { pct: 5, agentSharePct: 40 }
const cash = (cadence: string | null) => ({ cadence, source: 'agent', maturityDate: end })

test('a cash daily, weekly or monthly plan redeemed early pays the fee, with the agent’s share', () => {
  for (const cadence of [null, 'daily', 'weekly', 'monthly']) {
    assert.deepEqual(cashEarlyFeeOn(cash(cadence), 100000, rate, before), { fee: 5000, agent: 2000 }, String(cadence))
  }
})

test('no fee at or after the plan’s end', () => {
  assert.deepEqual(cashEarlyFeeOn(cash('daily'), 100000, rate, end), { fee: 0, agent: 0 })
  assert.deepEqual(cashEarlyFeeOn(cash('daily'), 100000, rate, after), { fee: 0, agent: 0 })
})

test('online, flexible and Ajo plans never pay it: they have their own early charges', () => {
  assert.equal(paysCashEarlyFee({ cadence: 'daily', source: 'self' }), false)
  assert.equal(paysCashEarlyFee({ cadence: 'flexible', source: 'agent' }), false)
  assert.equal(paysCashEarlyFee({ cadence: 'ajo', source: 'agent' }), false)
  assert.deepEqual(cashEarlyFeeOn({ cadence: 'weekly', source: 'self', maturityDate: end }, 100000, rate, before), { fee: 0, agent: 0 })
})

test('a 0% fee, or an empty balance, charges nothing', () => {
  assert.deepEqual(cashEarlyFeeOn(cash('daily'), 100000, { pct: 0, agentSharePct: 50 }, before), { fee: 0, agent: 0 })
  assert.deepEqual(cashEarlyFeeOn(cash('daily'), -50, rate, before), { fee: 0, agent: 0 })
})

test('the setting is checked field by field', () => {
  assert.equal(parseCashEarlyFee({ pct: '5', agentSharePct: '40' }).ok, true)
  const bad = parseCashEarlyFee({ pct: 30, agentSharePct: 101 })
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ['agentSharePct', 'pct'])
  assert.equal(parseCashEarlyFee({ pct: '', agentSharePct: 0 }).ok, false)
  assert.equal(parseCashEarlyFee(null).ok, false)
})

test('collectionFee adds the early fee to a cash weekly plan’s commission fee, only before its end', async () => {
  const { collectionFee, GO_LIVE_KEY } = await import('../src/lib/commission-ledger')
  const settings: Record<string, string> = { [GO_LIVE_KEY]: '2026-11-03T13:05:00Z', cashEarlyFee: JSON.stringify(rate) }
  const client = {
    platformSetting: { findUnique: async ({ where: { key } }: { where: { key: string } }) => (key in settings ? { value: settings[key] } : null) },
    // Weekly plans owe a commission only on deposits from before go-live: 10,000 of them here.
    transaction: { aggregate: async () => ({ _sum: { amount: 10000 } }) },
  } as never
  const weekly = { id: 'p', cadence: 'weekly', dailyAmount: 0, source: 'agent', maturityDate: end }
  const atEnd = await collectionFee(client, weekly, 100000, after) as { penalty: number; feeAgent: number }
  const early = await collectionFee(client, weekly, 100000, before) as { penalty: number; feeAgent: number }
  assert.equal(early.penalty, atEnd.penalty + 5000)
  assert.equal(early.feeAgent, atEnd.feeAgent + 2000)
  assert.ok(atEnd.penalty > 0, 'the commission fee is still there')
})
