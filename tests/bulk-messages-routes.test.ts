import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bulkSummary, canEdit, isNight, maskContact, maskText } from '../src/lib/bulk-message-rules'
import { parseBalance } from '../src/lib/kudisms-balance'
import type { BulkFilters } from '../src/lib/bulk-audience'

const now = new Date('2026-12-07T12:00:00Z')

test('a scheduled send can be edited until a minute before it goes', () => {
  assert.equal(canEdit({ status: 'Scheduled', scheduledAt: new Date(now.getTime() + 120_000) }, now), true)
  assert.equal(canEdit({ status: 'Scheduled', scheduledAt: new Date(now.getTime() + 30_000) }, now), false)
})

test('edit after start is refused', () => {
  assert.equal(canEdit({ status: 'Sending', scheduledAt: new Date(now.getTime() + 3_600_000) }, now), false)
  assert.equal(canEdit({ status: 'Cancelled', scheduledAt: new Date(now.getTime() + 3_600_000) }, now), false)
})

const f = (o: Partial<BulkFilters>): BulkFilters =>
  ({ groups: [], agentIds: [], states: [], lgas: [], status: 'active', noSavingDays: null, pickedCustomerIds: [], pickedAgentIds: [], ...o })

test('a plain summary of who it went to', () => {
  assert.equal(bulkSummary(f({ groups: ['cash'], agentIds: ['a', 'b'], states: ['Lagos'] })), 'Cash customers of 2 agents in Lagos, active')
  assert.equal(bulkSummary(f({ groups: ['cash', 'online', 'agents'], status: 'any' })), 'Cash customers, online customers and agents')
  assert.equal(bulkSummary(f({ groups: ['online'], noSavingDays: 14, status: 'notActive' })), 'Online customers with no savings in 14 days, not active')
  assert.equal(bulkSummary(f({ pickedCustomerIds: ['x'], pickedAgentIds: ['y', 'z'] })), '3 people picked by hand')
  assert.equal(bulkSummary(f({ groups: ['agents'], pickedCustomerIds: ['x'] })), 'Agents, active, plus 1 picked by hand')
})

test('night is 9 pm to 7 am Lagos time', () => {
  assert.equal(isNight(new Date('2026-12-07T19:59:00Z')), false) // 20:59 Lagos
  assert.equal(isNight(new Date('2026-12-07T20:00:00Z')), true) // 21:00
  assert.equal(isNight(new Date('2026-12-08T05:59:00Z')), true) // 06:59
  assert.equal(isNight(new Date('2026-12-08T06:00:00Z')), false) // 07:00
})

test('the KudiSMS balance is read from the shapes it may come in', () => {
  assert.equal(parseBalance({ status: 'success', balance: '1,234.50' }), 1234.5)
  assert.equal(parseBalance({ balance: 80 }), 80)
  assert.equal(parseBalance({ status: 'success', data: { balance: '₦3,200' } }), 3200)
  assert.equal(parseBalance({ status: 'error', error_code: '300', balance: 5 }), null)
  assert.equal(parseBalance({ status: 'success' }), null)
  assert.equal(parseBalance('nope'), null)
})

test('M5: view-only staff see contact details masked', () => {
  assert.equal(maskContact('08031234567'), '0803****567')
  assert.equal(maskContact('ada.obi@gmail.com'), 'a***@gmail.com')
  assert.equal(maskContact('a@x.ng'), 'a***@x.ng')
  assert.equal(maskContact('123'), '***')
})

test('M5: contacts inside an error message are masked too', () => {
  assert.equal(maskText('550 Mailbox ada.obi@gmail.com not found'), '550 Mailbox a***@gmail.com not found')
  assert.equal(maskText('Invalid number 2348031234567'), 'Invalid number 2348****567')
  assert.equal(maskText('No package attached to this service'), 'No package attached to this service')
  assert.equal(maskText(null), null)
})

test('bulkSummary names where people live', () => {
  assert.equal(bulkSummary(f({ groups: ['agents'], where: 'abroad' })), 'Agents living abroad, active')
  assert.equal(bulkSummary(f({ groups: ['online'], where: 'nigeria', status: 'any' })), 'Online customers living in Nigeria')
})
