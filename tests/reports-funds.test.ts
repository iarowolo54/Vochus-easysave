//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-funds.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balanceChangesFrom, rebuildFunds, type FundsTotals } from '../src/lib/reports/funds'

const at = new Date('2026-12-04T10:00:00Z')
const now = (): FundsTotals => ({
  cash: 1000, online: 500, total: 1500,
  byAgent: new Map([['a1', { cash: 1000, online: 0 }], ['a2', { cash: 0, online: 500 }]]),
})

test('rebuild takes later changes back off today’s balances', () => {
  const r = rebuildFunds(now(), [
    { at, agentId: 'a1', kind: 'cash', delta: 200 },
    { at, agentId: 'a2', kind: 'online', delta: -100 },
  ])
  assert.deepEqual([r.cash, r.online, r.total], [800, 600, 1400])
  assert.deepEqual(r.byAgent.get('a1'), { cash: 800, online: 0 })
  assert.deepEqual(r.byAgent.get('a2'), { cash: 0, online: 600 })
})

test('no changes leaves the figure as it is, and does not touch the input', () => {
  const n = now()
  const r = rebuildFunds(n, [])
  assert.deepEqual([r.cash, r.online, r.total], [1000, 500, 1500])
  rebuildFunds(n, [{ at, agentId: 'a1', kind: 'cash', delta: 50 }])
  assert.equal(n.cash, 1000)
  assert.deepEqual(n.byAgent.get('a1'), { cash: 1000, online: 0 })
})

test('an agent who only appears in the changes gets a row', () => {
  const r = rebuildFunds(now(), [{ at, agentId: 'a3', kind: 'cash', delta: -40 }])
  assert.deepEqual(r.byAgent.get('a3'), { cash: 40, online: 0 })
  assert.equal(r.total, r.cash + r.online)
})

test('balance changes from rows: saving net of fee, fee from savings, refund, paid redemption', () => {
  const ch = balanceChangesFrom(
    [
      { type: 'saving', amount: 1000, feeTaken: 50, createdAt: at, agentId: 'a1', customerType: 'offline' },
      { type: 'registration_savings', amount: 200, feeTaken: 0, createdAt: at, agentId: 'a1', customerType: 'offline' },
      { type: 'fee_refund', amount: 30, feeTaken: 0, createdAt: at, agentId: 'a2', customerType: 'online' },
      { type: 'wallet_funding', amount: 9999, feeTaken: 0, createdAt: at, agentId: 'a1', customerType: null },
    ],
    [{ balance: 700, decidedAt: at, agentId: 'a2', customerType: 'online' }],
  )
  assert.deepEqual(ch.map((c) => [c.agentId, c.kind, c.delta]), [
    ['a1', 'cash', 950], ['a1', 'cash', -200], ['a2', 'online', 30], ['a2', 'online', -700],
  ])
})

test('a referral bonus moved into a plan raises the balance from that moment (rebuild takes it back off earlier days)', () => {
  const at = new Date('2026-12-06T09:00:00Z')
  const changes = balanceChangesFrom([{ type: 'referral_bonus', amount: 500, feeTaken: 0, createdAt: at, agentId: 'a1', customerType: 'online' }], [])
  assert.equal(changes.length, 1)
  assert.equal(changes[0].delta, 500)
  assert.equal(changes[0].kind, 'online')
})
