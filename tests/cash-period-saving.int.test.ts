// Verifies weekly and monthly CASH plans are paid by the period: Record saving takes any part of what's left in the
// week or month, Bulk Savings buys whole periods at exactly what's left in each, and nothing can overpay a period.
// Writes to this checkout's dev.db and cleans up after itself.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { prisma } from '../src/lib/prisma'
import { lagosKey } from '../src/lib/cash-periods'

const stub = { getServerSession: async (..._a: unknown[]): Promise<unknown> => null }
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const realLoad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  const mod = realLoad.call(this, req, ...rest) as Record<string, unknown>
  if (req === 'next-auth') return new Proxy(mod, { get: (t, k) => (k === 'getServerSession' ? stub.getServerSession : t[k as string]) })
  return mod
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const bulk = require('../src/app/api/transactions/saving/bulk/route') as typeof import('../src/app/api/transactions/saving/bulk/route')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const single = require('../src/app/api/transactions/saving/route') as typeof import('../src/app/api/transactions/saving/route')

const rid = Math.random().toString(36).slice(2, 8)
const DAY = 86400000
let agentDbId = ''
let seq = 0
const customerIds: string[] = []
const planIds: string[] = []
const buy = (body: unknown) => bulk.POST({ json: async () => body } as never)
const save = (body: unknown) => single.POST({ json: async () => body } as never)
const get = (planId: string) => bulk.GET({ nextUrl: new URL(`http://x/?planId=${planId}`) } as never)
const wallet = async () => (await prisma.agent.findUniqueOrThrow({ where: { id: agentDbId } })).walletBalance
const setWallet = (n: number) => prisma.agent.update({ where: { id: agentDbId }, data: { walletBalance: n } })
const balance = async (id: string) => (await prisma.savingsPlan.findUniqueOrThrow({ where: { id } })).balance

/** A cash plan that started `daysAgo` days ago (so today is inside its second week when daysAgo is 8). */
async function cashPlan(cadence: 'weekly' | 'monthly', perPeriod: number, periodDays: number, daysAgo: number) {
  const n = ++seq
  const c = await prisma.customer.create({
    data: { customerId: `CP-${rid}-${n}`, agentId: agentDbId, firstName: 'C', lastName: 'P', phone: `07${rid}${n}`.padEnd(11, '0').slice(0, 11), address: 'x', nokName: 'n', nokRelation: 'r', nokPhone: '0800' },
  })
  customerIds.push(c.id)
  const start = new Date(Date.now() - daysAgo * DAY)
  const plan = await prisma.savingsPlan.create({
    data: { customerId: c.id, dailyAmount: perPeriod / (cadence === 'weekly' ? 7 : 30), periodDays, cadence, goal: 'x', startDate: start, maturityDate: new Date(start.getTime() + periodDays * DAY), balance: 0, status: 'Active', source: 'agent' },
  })
  planIds.push(plan.id)
  return { c, plan }
}
type Period = { key: string; left: number; paid: number; state: string }
const periods = async (planId: string) => ((await (await get(planId)).json()) as { periods: Period[] }).periods

before(async () => {
  const a = await prisma.agent.create({ data: { agentId: `CP-${rid}`, phone: `0795${rid}`, name: 'A', location: 'x', password: 'x', walletBalance: 100000 } })
  agentDbId = a.id
  stub.getServerSession = async () => ({ user: { agentId: a.agentId } })
})

after(async () => {
  M._load = realLoad
  await prisma.commissionLedger.deleteMany({ where: { customerId: { in: customerIds } } })
  await prisma.transaction.deleteMany({ where: { customerId: { in: customerIds } } })
  await prisma.auditLog.deleteMany({ where: { actorId: agentDbId } })
  await prisma.savingsPlan.deleteMany({ where: { id: { in: planIds } } })
  await prisma.agentReward.deleteMany({ where: { customerId: { in: customerIds } } })
  await prisma.notification.deleteMany({ where: { recipientId: { in: [...customerIds, agentDbId] } } })
  await prisma.customer.deleteMany({ where: { id: { in: customerIds } } })
  await prisma.agent.deleteMany({ where: { id: agentDbId } })
  await prisma.$disconnect()
})

test('GET: a weekly cash plan lists whole weeks with what is left in each', async () => {
  const { plan } = await cashPlan('weekly', 1000, 28, 8)
  const body = await (await get(plan.id)).json()
  assert.equal(body.wholePeriods, true)
  assert.equal(body.unit, 'week')
  assert.equal(body.periods.length, 4)
  assert.deepEqual(body.periods.map((p: Period) => [p.left, p.state]), [[1000, 'missed'], [1000, 'due'], [1000, 'upcoming'], [1000, 'upcoming']])
})

test('Record saving: part payments, several a day, never more than what is left, then refused once paid in full', async () => {
  const { c, plan } = await cashPlan('weekly', 1000, 28, 8)
  await setWallet(5000)
  const body = (amount: number) => ({ customerId: c.id, amount, method: 'Cash', planId: plan.id })
  assert.equal((await save(body(400))).status, 200)
  assert.equal((await save(body(300))).status, 200) // same day: allowed on a period plan
  const over = await save(body(300.01))
  assert.equal(over.status, 400)
  assert.match((await over.json()).error, /₦300 left/)
  assert.equal((await save(body(300))).status, 200)
  const full = await save(body(1))
  assert.equal(full.status, 409)
  assert.equal((await full.json()).error, 'This week is already paid in full.')
  assert.equal(await wallet(), 4000)
  assert.equal(await balance(plan.id), 1000)
  const now = (await periods(plan.id)).find(p => p.state === 'paid')
  assert.equal(now?.key, lagosKey(new Date(plan.startDate.getTime() + 7 * DAY)))
})

test('Bulk: a part-paid week costs only what is left; one saving per week; the wallet pays exactly the total', async () => {
  const { c, plan } = await cashPlan('weekly', 1000, 28, 8)
  await setWallet(5000)
  // Week 1 (missed) gets 142.86 x 5 the old way, recorded on its days.
  for (let i = 0; i < 5; i++) {
    await prisma.transaction.create({ data: { ref: `CP-old-${rid}-${plan.id}-${i}`, agentId: agentDbId, customerId: c.id, planId: plan.id, type: 'saving', amount: 142.86, status: 'Done', createdAt: new Date(plan.startDate.getTime() + i * DAY) } })
  }
  await prisma.savingsPlan.update({ where: { id: plan.id }, data: { balance: 714.3 } })
  const ps = await periods(plan.id)
  assert.deepEqual([ps[0].state, ps[0].left], ['part', 285.7])
  const res = await buy({ customerId: c.id, dates: [ps[0].key, ps[2].key], method: 'Cash', planId: plan.id })
  assert.equal(res.status, 200)
  const out = await res.json()
  assert.equal(out.total, 1285.7)
  assert.equal(out.count, 2)
  assert.equal(await wallet(), 3714.3)
  assert.equal(await balance(plan.id), 2000)
  const after = await periods(plan.id)
  assert.deepEqual(after.map(p => p.state), ['paid', 'due', 'paid', 'upcoming'])
  // Each new saving sits inside its own week: week 1's on its last day, week 3's on its first.
  const rows = await prisma.transaction.findMany({ where: { planId: plan.id, ref: { in: out.transactions.map((t: { ref: string }) => t.ref) } }, orderBy: { createdAt: 'asc' } })
  assert.deepEqual(rows.map(r => [r.amount, lagosKey(r.createdAt)]), [[285.7, lagosKey(new Date(plan.startDate.getTime() + 6 * DAY))], [1000, ps[2].key]])
})

test('Bulk: a week already paid in full, or a key that is not the start of a week, is refused and the wallet is untouched', async () => {
  const { c, plan } = await cashPlan('weekly', 1000, 28, 8)
  await setWallet(5000)
  const ps = await periods(plan.id)
  assert.equal((await buy({ customerId: c.id, dates: [ps[1].key], method: 'Cash', planId: plan.id })).status, 200)
  const again = await buy({ customerId: c.id, dates: [ps[1].key, ps[2].key], method: 'Cash', planId: plan.id })
  assert.equal(again.status, 409)
  const mid = lagosKey(new Date(plan.startDate.getTime() + 2 * DAY))
  assert.equal((await buy({ customerId: c.id, dates: [mid], method: 'Cash', planId: plan.id })).status, 400)
  assert.equal(await wallet(), 4000)
  assert.equal(await balance(plan.id), 1000)
})

test('Monthly: Bulk Savings records one 10,000 month as ONE saving (no 30 x 333.33)', async () => {
  const { c, plan } = await cashPlan('monthly', 10000, 365, 2)
  await setWallet(20000)
  const ps = await periods(plan.id)
  assert.equal(ps.length, 13)
  assert.equal(ps[12].left, 1666.67)
  const res = await buy({ customerId: c.id, dates: [ps[0].key], method: 'Cash', planId: plan.id })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).total, 10000)
  const rows = await prisma.transaction.findMany({ where: { planId: plan.id, type: 'saving' } })
  assert.deepEqual(rows.map(r => r.amount), [10000])
  assert.equal(await wallet(), 10000)
  const single1 = await save({ customerId: c.id, amount: 1, method: 'Cash', planId: plan.id })
  assert.equal(single1.status, 409)
  assert.equal((await single1.json()).error, 'This month is already paid in full.')
})

test('an insufficient wallet writes nothing', async () => {
  const { c, plan } = await cashPlan('weekly', 1000, 28, 8)
  await setWallet(500)
  const ps = await periods(plan.id)
  const res = await buy({ customerId: c.id, dates: [ps[1].key], method: 'Cash', planId: plan.id })
  assert.notEqual(res.status, 200)
  assert.equal(await prisma.transaction.count({ where: { planId: plan.id } }), 0)
  assert.equal(await wallet(), 500)
})
