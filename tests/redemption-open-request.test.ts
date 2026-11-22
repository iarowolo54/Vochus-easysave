// What an agent is told about a request already holding a plan, and when they may cancel it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canAgentCancel, describeOpenRequest } from '../src/lib/redemption-open-request'

const expiry = new Date('2026-11-22T07:22:48Z')
const row = (over: Partial<{ ref: string; status: string; tokenExpiry: Date | null }> = {}) => ({
  id: 'r1', ref: 'RDM-ABC', status: 'Pending', netPayout: 9000, payoutMethod: 'Cash', tokenExpiry: expiry as Date | null, ...over,
})

test('an agent-made request still waiting for the code can be cancelled and shows when the code ends', () => {
  const info = describeOpenRequest(row())
  assert.equal(info.stage, 'code')
  assert.equal(info.canCancel, true)
  assert.equal(info.codeExpires, expiry.toISOString())
  assert.equal(info.netPayout, 9000)
})

test('once the code is confirmed it is with the office and the agent cannot cancel', () => {
  for (const status of ['AgentApproved', 'AwaitingOTP', 'Finalizing', 'Approved']) {
    const info = describeOpenRequest(row({ status }))
    assert.equal(info.stage, 'office', status)
    assert.equal(info.canCancel, false, status)
    assert.equal(info.codeExpires, null, status)
  }
})

test("a customer's own request waits for the agent and is not the agent's to cancel", () => {
  const info = describeOpenRequest(row({ ref: 'RED-XYZ', status: 'TokenValidated' }))
  assert.equal(info.stage, 'agent')
  assert.equal(info.canCancel, false)
  assert.equal(canAgentCancel(row({ ref: 'RED-XYZ' })), false)
})

test('a request with no code (made by the office) cannot be cancelled by the agent', () => {
  assert.equal(canAgentCancel(row({ tokenExpiry: null })), false)
})
