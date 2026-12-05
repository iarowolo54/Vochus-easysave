//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-classify.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEPOSIT_TYPES, METHOD_LABEL, depositMethod, redemptionGroup, saverKind } from '../src/lib/reports/classify'

const t = (method: string | null, paidByAgentId: string | null = null) => ({ type: 'saving', method, paidByAgentId })

test('saver kind follows Customer.type; anything but online is a cash saver', () => {
  assert.equal(saverKind('offline'), 'cash')
  assert.equal(saverKind(null), 'cash')
  assert.equal(saverKind('online'), 'online')
})

test('deposit methods', () => {
  assert.equal(depositMethod(t('Transfer', 'agent1')), 'agentPaid')
  assert.equal(depositMethod(t('Cash', 'agent1')), 'agentPaid')
  assert.equal(depositMethod(t('Paystack')), 'card')
  assert.equal(depositMethod(t('Transfer')), 'transfer')
  assert.equal(depositMethod(t('transfer')), 'transfer')
  assert.equal(depositMethod(t('Bank transfer')), 'transfer')
  assert.equal(depositMethod(t('Cash')), 'cash')
  assert.equal(depositMethod(t('cash')), 'cash')
  assert.equal(depositMethod(t(null)), 'cash')
  assert.equal(depositMethod(t('Barter')), 'other')
})

test('every method has a label', () => {
  assert.equal(METHOD_LABEL.cash, 'Cash collected by agent')
  assert.equal(METHOD_LABEL.agentPaid, 'Agent paid for online saver')
  assert.equal(METHOD_LABEL.other, 'Other')
})

test('only savings count as deposits into plans', () => {
  assert.deepEqual([...DEPOSIT_TYPES], ['saving'])
})

test('redemption status groups', () => {
  assert.equal(redemptionGroup('Approved'), 'paid')
  for (const s of ['Pending', 'AgentApproved', 'AwaitingOTP', 'TokenValidated', 'Processing', 'Finalizing']) assert.equal(redemptionGroup(s), 'waiting', s)
  assert.equal(redemptionGroup('Rejected'), 'rejected')
  assert.equal(redemptionGroup('Cancelled'), 'rejected')
  assert.equal(redemptionGroup('Weird'), 'other')
})
