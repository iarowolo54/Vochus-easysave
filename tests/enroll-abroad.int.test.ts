// Online sign-up from abroad (Dec 2026): country + town or city instead of a Nigerian state/LGA, +CC phone.
// Integration test: writes to the local dev.db (run it in a worktree), cleans up after itself.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { prisma } from '../src/lib/prisma'

process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || 'test-secret-enroll-abroad'

const rid = Math.random().toString(36).slice(2, 10)
const aid = `EA-${rid}`
const email = `abroad_${rid}@example.com`
const ukMobile = '07400 ' + String(Math.floor(100000 + Math.random() * 900000))
let POST: (req: any) => Promise<Response>
let agentId = ''
let ipSeq = 0

function req(body: Record<string, unknown>) {
  const ip = `198.51.100.${++ipSeq}`
  return { json: async () => body, headers: { get: (n: string) => (n.toLowerCase() === 'x-forwarded-for' ? ip : null) } }
}
const body = (o: Record<string, unknown> = {}) => ({
  aid, firstName: 'Tolu', lastName: 'Abroad', phone: '+44 ' + ukMobile.slice(1), email,
  address: '12 Camden Road, Camden', nokName: 'Kin', nokRelation: 'Brother', nokPhone: '08090001122', password: 'secret1',
  gender: 'Female', dob: '1990-05-01', photoUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
  dailyAmount: 500, periodDays: 90, goal: 'Rent', country: 'GB', city: 'London', ...o,
})

before(async () => {
  ;({ POST } = await import('../src/app/api/customer/enroll/route'))
  agentId = (await prisma.agent.create({ data: { agentId: aid, phone: `0752${rid}`, name: 'Agent A', location: 'Ikeja', password: 'x' } })).id
  await prisma.emailOTP.create({ data: { email, code: '000000', verified: true, expiresAt: new Date(Date.now() + 10 * 60_000) } })
})

after(async () => {
  const ids = (await prisma.customer.findMany({ where: { agentId }, select: { id: true } })).map(c => c.id)
  await prisma.savingsPlan.deleteMany({ where: { customerId: { in: ids } } })
  await prisma.customer.deleteMany({ where: { id: { in: ids } } })
  await prisma.emailOTP.deleteMany({ where: { email } })
  await prisma.agent.deleteMany({ where: { id: agentId } })
  await prisma.$disconnect()
})

test('abroad without a town or city is refused', async () => {
  const res = await POST(req(body({ city: ' ' })))
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'Enter your town or city.')
})

test('an unknown country is refused', async () => {
  assert.equal((await POST(req(body({ country: 'ZZ' })))).status, 400)
})

test('abroad sign-up stores country, city and the +44 number; no Nigerian state or LGA', async () => {
  const res = await POST(req(body({ state: 'Lagos', lga: 'Ikeja' })))
  assert.ok(res.status === 200 || res.status === 201, `status ${res.status}: ${JSON.stringify(await res.clone().json())}`)
  const c = await prisma.customer.findFirstOrThrow({ where: { agentId }, select: { country: true, city: true, state: true, lga: true, phone: true } })
  assert.deepEqual(c, { country: 'GB', city: 'London', state: null, lga: null, phone: '+44' + ukMobile.slice(1).replace(' ', '') })
})
