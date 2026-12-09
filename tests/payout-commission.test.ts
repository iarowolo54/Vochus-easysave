// Unit test: adding up the fee and agent commission behind one payout from its ledger rows.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sumPayoutCommission } from '../src/lib/payout-commission'

test('fees taken from savings, refunds netted out, plus the fee at payout', () => {
  const rows = [
    { sourceRef: 'TXN-1', party: 'agent', amount: 120 }, { sourceRef: 'TXN-1', party: 'platform', amount: 80 },
    { sourceRef: 'TXN-2', party: 'agent', amount: 120 }, { sourceRef: 'TXN-2', party: 'platform', amount: 80 },
    { sourceRef: 'TXN-2', party: 'agent', amount: -120 }, { sourceRef: 'TXN-2', party: 'platform', amount: -80 },
    { sourceRef: 'RDM-1', party: 'agent', amount: 180 }, { sourceRef: 'RDM-1', party: 'platform', amount: 270 },
  ]
  assert.deepEqual(sumPayoutCommission(rows, 'RDM-1'), { fromSavings: { fee: 200, agent: 120 }, atPayout: { fee: 450, agent: 180 }, agentTotal: 300 })
})

test('Olaniyi Abimbola (RDM-MXFTOYCT): ₦600 taken from savings, nothing at payout, ₦360 to the agent', () => {
  const rows = ['TXN-10055', 'TXN-4A169CE7F16F', 'TXN-99A225A3D4E3'].flatMap(ref => [{ sourceRef: ref, party: 'agent', amount: 120 }, { sourceRef: ref, party: 'platform', amount: 80 }])
  assert.deepEqual(sumPayoutCommission(rows, 'RDM-MXFTOYCT'), { fromSavings: { fee: 600, agent: 360 }, atPayout: { fee: 0, agent: 0 }, agentTotal: 360 })
})
