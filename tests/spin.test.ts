import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pickSlice, parseWheel, parseSpinSettings, isOpen, eligibleSlices, holdDecision, spinEnrolRules, chancePercents,
  expectedPrizePerSpin, STARTER_WHEEL, MAX_SPINS, type Slice,
} from '../src/lib/spin'

const s = (id: string, kind: Slice['kind'], amount: number, chance: number): Slice => ({ id, label: id, kind, amount, chance, color: '#000000' })

test('weighted pick walks the chances in order', () => {
  const wheel = [s('a', 'prize', 100, 1), s('b', 'none', 0, 1), s('c', 'prize', 200, 2)]
  assert.equal(pickSlice(wheel, 1000, 0)?.id, 'a')
  assert.equal(pickSlice(wheel, 1000, 0.3)?.id, 'b')
  assert.equal(pickSlice(wheel, 1000, 0.5)?.id, 'c')
  assert.equal(pickSlice(wheel, 1000, 0.99)?.id, 'c')
})

test('a prize bigger than the free pool never comes up', () => {
  const wheel = [s('small', 'prize', 2000, 1), s('big', 'prize', 20000, 50), s('none', 'none', 0, 1)]
  for (let r = 0; r < 1; r += 0.01) assert.notEqual(pickSlice(wheel, 10000, r)?.id, 'big')
})

test('closed when no prize fits the pool', () => {
  const wheel = [s('big', 'prize', 20000, 1), s('none', 'none', 0, 5), s('again', 'again', 0, 5)]
  assert.equal(pickSlice(wheel, 10000, 0.5), null)
  assert.equal(isOpen({ enabled: true }, wheel, 10000), false)
  assert.equal(isOpen({ enabled: true }, wheel, 20000), true)
  assert.equal(isOpen({ enabled: false }, wheel, 20000), false)
})

test('a zero-chance slice never comes up', () => {
  const wheel = [s('a', 'prize', 100, 0), s('b', 'prize', 100, 1)]
  for (let r = 0; r < 1; r += 0.05) assert.equal(pickSlice(wheel, 1000, r)?.id, 'b')
})

test('try again stops on the last spin', () => {
  const wheel = [s('p', 'prize', 100, 1), s('again', 'again', 0, 1)]
  assert.ok(eligibleSlices(wheel, 1000, 0).some(x => x.kind === 'again'))
  assert.ok(!eligibleSlices(wheel, 1000, MAX_SPINS - 1).some(x => x.kind === 'again'))
})

test('wheel validation', () => {
  const ok = STARTER_WHEEL
  assert.equal(parseWheel(ok).ok, true)
  assert.equal(parseWheel({ slices: ok }).ok, true)
  assert.equal(parseWheel([ok[0]]).ok, false)
  assert.equal(parseWheel(Array(13).fill(ok[0])).ok, false)
  assert.equal(parseWheel([{ ...ok[0], label: 'x'.repeat(19) }, ok[1]]).ok, false)
  assert.equal(parseWheel([{ ...ok[0], amount: 0 }, ok[3]]).ok, false)
  assert.equal(parseWheel([{ ...ok[0], amount: 2.5 }, ok[3]]).ok, false)
  assert.equal(parseWheel([{ ...ok[0], color: 'red' }, ok[3]]).ok, false)
  assert.equal(parseWheel(ok.map(x => ({ ...x, chance: 0 }))).ok, false)
  assert.equal(parseWheel([ok[3], ok[4]]).ok, false) // no prize at all
  const noneAmount = parseWheel([ok[0], { ...ok[3], amount: 500 }])
  assert.ok(noneAmount.ok && noneAmount.slices[1].amount === 0) // a no-prize slice never carries money
})

test('settings validation', () => {
  assert.deepEqual(parseSpinSettings({ enabled: true, houseAgentCode: 'agt-00005', holdHours: 48 }), { ok: true, value: { enabled: true, houseAgentCode: 'AGT-00005', holdHours: 48 } })
  assert.equal(parseSpinSettings({ houseAgentCode: 'AGT-00005', holdHours: 0 }).ok, false)
  assert.equal(parseSpinSettings({ houseAgentCode: 'AGT-00005', holdHours: 169 }).ok, false)
  assert.equal(parseSpinSettings({ houseAgentCode: 'AGENT5', holdHours: 48 }).ok, false)
})

test('holding a prize', () => {
  assert.equal(holdDecision(null, 1000), 'not_won')
  assert.equal(holdDecision({ status: 'Lost', amount: 0 }, 1000), 'not_won')
  assert.equal(holdDecision({ status: 'Again', amount: 0 }, 1000), 'not_won')
  assert.equal(holdDecision({ status: 'Held', amount: 5000 }, 1000), 'already_held')
  assert.equal(holdDecision({ status: 'Claimed', amount: 5000 }, 1000), 'already_held')
  assert.equal(holdDecision({ status: 'Won', amount: 5000 }, 4999), 'pool_empty')
  assert.equal(holdDecision({ status: 'Won', amount: 5000 }, 5000), 'ok')
})

test('sign-up claim rules', () => {
  const now = new Date('2026-12-12T10:00:00Z')
  const later = new Date('2026-12-13T10:00:00Z')
  const held = { status: 'Held', email: 'ada@x.com', heldUntil: later }
  assert.equal(spinEnrolRules(held, ' ADA@x.com ', now), 'ok')
  assert.equal(spinEnrolRules(held, 'bob@x.com', now), 'mismatch')
  assert.equal(spinEnrolRules({ ...held, heldUntil: now }, 'ada@x.com', now), 'expired')
  assert.equal(spinEnrolRules({ ...held, status: 'Expired' }, 'ada@x.com', now), 'expired')
  assert.equal(spinEnrolRules({ ...held, status: 'Claimed' }, 'ada@x.com', now), 'missing')
  assert.equal(spinEnrolRules(null, 'ada@x.com', now), 'missing')
})

test('odds and expected cost shown to the admin', () => {
  assert.deepEqual(chancePercents([{ chance: 1 }, { chance: 3 }, { chance: 0 }]), [25, 75, 0])
  // 30% × 2000 + 12% × 5000 + 4% × 10000 + 1% × 20000 = 600 + 600 + 400 + 200
  assert.equal(expectedPrizePerSpin(STARTER_WHEEL), 1800)
})
