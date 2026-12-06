import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bonusDebitAllowed } from '../src/lib/bonus-wallet'
import { payoutPurpose } from '../src/lib/bonus-payout-code'

test('an amount is needed', () => {
  for (const a of [0, -5, NaN]) assert.equal(bonusDebitAllowed(500, a), 'Enter an amount.')
})

test('up to the whole balance, allowing for float dust', () => {
  assert.equal(bonusDebitAllowed(500, 500), null)
  assert.equal(bonusDebitAllowed(500, 500.004), null)
  assert.equal(bonusDebitAllowed(500, 120), null)
})

test('more than the balance says how much there is', () => {
  assert.equal(bonusDebitAllowed(500, 501), 'You have ₦500 in your referral bonus.')
})

test('a double tap after the balance was spent is refused', () => {
  assert.equal(bonusDebitAllowed(0, 100), 'You have ₦0 in your referral bonus.')
})

test('a payout code is tied to the exact amount', () => {
  assert.equal(payoutPurpose('c1', 300), 'bonus_payout:c1:30000')
  assert.notEqual(payoutPurpose('c1', 300), payoutPurpose('c1', 3000))
})

import * as bonusWallet from '../src/lib/bonus-wallet'
import { existsSync } from 'node:fs'

test('the bonus can’t be moved into savings (owner, 2026-12-06): no move function, no move routes', () => {
  assert.equal('moveBonusToSavings' in bonusWallet, false)
  assert.equal(existsSync('src/app/api/customer/referral/move'), false)
  assert.equal(existsSync('src/app/api/customers/[id]/referral/move'), false)
})

import { withdrawalAmountError, MIN_BONUS_WITHDRAWAL, accountNameMatches } from '../src/lib/bonus-wallet'

test('a bank withdrawal is at least ₦100, and never more than the balance', () => {
  assert.equal(MIN_BONUS_WITHDRAWAL, 100)
  assert.equal(withdrawalAmountError(500, 0.01), 'The smallest withdrawal is ₦100.')
  assert.equal(withdrawalAmountError(50, 50), 'The smallest withdrawal is ₦100.')
  assert.equal(withdrawalAmountError(500, 600), 'You have ₦500 in your referral bonus.')
  assert.equal(withdrawalAmountError(500, 100), null)
})

test('the office is warned when the account name shares no name with the customer', () => {
  assert.equal(accountNameMatches({ firstName: 'Tunde', lastName: 'Adebayo' }, 'ADEBAYO TUNDE JOSEPH'), true)
  assert.equal(accountNameMatches({ firstName: 'Tunde', lastName: 'Adebayo' }, 'Chinedu Okafor'), false)
})
