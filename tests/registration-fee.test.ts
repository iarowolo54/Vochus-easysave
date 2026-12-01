// Unit test: a registration fee paid from the customer's savings — how much each saving pays and where it goes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseFeeFrom, registrationSplit, registrationTake } from '../src/lib/registration-fee'
import { notifications } from '../src/lib/notifications'

const savingsNotifications = (f: { amount: number; fee: number; registrationFee: number }) =>
  notifications.savingsReceived({ ref: 'R1', customerId: 'c', agentId: 'a', customerName: 'Ada Obi', planGoal: 'Rent', onlineTransfer: false, ...f })

test('only the exact word "savings" picks savings; anything else stays on the wallet', () => {
  assert.equal(parseFeeFrom('savings'), 'savings')
  for (const v of ['wallet', 'Savings', '', undefined, null, 1, {}]) assert.equal(parseFeeFrom(v), 'wallet')
})

test('a saving pays what is owed, or all of itself if that is less', () => {
  assert.equal(registrationTake(500, 200), 200)
  assert.equal(registrationTake(100, 200), 100)
  assert.equal(registrationTake(0, 200), 0)
  assert.equal(registrationTake(500, 0), 0)
  assert.equal(registrationTake(500, -5), 0)
})

test('paid at once, the fee splits ₦300 card cost and ₦200 revenue, as from the wallet', () => {
  assert.deepEqual(registrationSplit(500, 500, 500), { card: 300, revenue: 200 })
})

test('paid in parts, the card cost fills first, then revenue', () => {
  // ₦200 a day: 200 card, then 100 card + 100 revenue, then 100 revenue.
  assert.deepEqual(registrationSplit(500, 500, 200), { card: 200, revenue: 0 })
  assert.deepEqual(registrationSplit(500, 300, 200), { card: 100, revenue: 100 })
  assert.deepEqual(registrationSplit(500, 100, 100), { card: 0, revenue: 100 })
})

test('the parts always add up to the full fee, split the same as a wallet payment', () => {
  let owed = 500, card = 0, revenue = 0
  for (const saving of [150, 150, 150, 150]) {
    const take = registrationTake(owed, saving)
    const s = registrationSplit(500, owed, take)
    card += s.card; revenue += s.revenue; owed -= take
  }
  assert.equal(owed, 0)
  assert.deepEqual({ card, revenue }, { card: 300, revenue: 200 })
})

test('the saving notification says how much went to the registration fee', () => {
  const [n] = savingsNotifications({ amount: 200, fee: 0, registrationFee: 200 })
  assert.equal(n.body, '₦200 went to your registration fee. ₦0 was added to your balance.')
  const [m] = savingsNotifications({ amount: 1000, fee: 0, registrationFee: 300 })
  assert.equal(m.body, '₦300 went to your registration fee. ₦700 was added to your balance.')
  const [plain] = savingsNotifications({ amount: 1000, fee: 0, registrationFee: 0 })
  assert.equal(plain.body, undefined)
})

test('the nightly safety net says the same as the live notice when a saving paid toward the registration fee', async () => {
  const { backfillEvents } = await import('../src/lib/notification-sweep')
  const { registrationRefOf } = await import('../src/lib/registration-fee')
  const cust = { id: 'c', agentId: 'a', firstName: 'Ada', lastName: 'Obi' }
  const ev = backfillEvents({
    savings: [{ ref: 'TXN-1', amount: 200, feeTaken: 0, method: 'Cash', note: null, createdAt: new Date(2026, 11, 1), plan: { goal: 'Rent', source: 'agent', customer: cust } }],
    registrationParts: new Map([[registrationRefOf('TXN-1').slice(0, -4), 200]]),
    collections: [], withdrawals: [], topUps: [],
  }, { since: new Date(2026, 10, 30) })
  assert.equal(ev[0].body, '₦200 went to your registration fee. ₦0 was added to your balance.')
  assert.equal(registrationRefOf('TXN-1'), 'TXN-1-REG')
})
