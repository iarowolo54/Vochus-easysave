// Unit test: sidebar counts only for pages the person may view, and the redemptions count is the office's turn only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NAV_COUNT_SCREENS, OFFICE_REDEMPTION_STATUSES, navCounts, visibleCountKeys } from '../src/lib/nav-counts'
import { SCREENS, type Perm } from '../src/lib/permissions'

const all = SCREENS.flatMap(s => s.actions.map(a => `${s.key}:${a}` as Perm))

test('the owner sees every count', () => {
  assert.deepEqual(visibleCountKeys(all).sort(), Object.keys(NAV_COUNT_SCREENS).sort())
})

test('staff only get counts for pages they can view', () => {
  assert.deepEqual(visibleCountKeys(['withdrawals:view']), ['withdrawals'])
  assert.deepEqual(visibleCountKeys(['bank-transfers:manage', 'audit:view']), ['bankTransfers'])
  assert.deepEqual(visibleCountKeys([]), [])
})

test('redemptions waiting on the customer or agent are not the office’s turn', () => {
  assert.ok(!OFFICE_REDEMPTION_STATUSES.includes('Pending'))
  assert.ok(!OFFICE_REDEMPTION_STATUSES.includes('TokenValidated'))
  assert.ok(OFFICE_REDEMPTION_STATUSES.includes('AgentApproved'))
})

test('navCounts asks only for the keys given and counts an agent once for docs and a photo', async () => {
  const asked: string[] = []
  const c = (name: string, n: number) => ({ count: async () => { asked.push(name); return n } })
  const client = {
    agentWithdrawal: c('withdrawals', 3),
    agentDocument: { findMany: async () => { asked.push('docs'); return [{ agentId: 'a1' }, { agentId: 'a2' }] } },
    agentPhotoRequest: { findMany: async () => { asked.push('photos'); return [{ agentId: 'a1' }] } },
  } as unknown as Parameters<typeof navCounts>[0]
  assert.deepEqual(await navCounts(client, ['withdrawals', 'agents']), { withdrawals: 3, agents: 2 })
  assert.deepEqual(asked.sort(), ['docs', 'photos', 'withdrawals'])
})
