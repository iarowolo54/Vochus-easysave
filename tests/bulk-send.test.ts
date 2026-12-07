import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runDue, type BulkStore, type RecipientRow, type SendDeps, type SendRow } from '../src/lib/bulk-send'
import type { Draft } from '../src/lib/bulk-audience'

type Msg = { id: string; status: string; scheduledAt: Date; reason?: string; send: SendRow; sent: number; failed: number }
type Row = RecipientRow & { sendId: string; status: string; claimedAt?: Date }

const tick = () => new Promise(r => setImmediate(r))

/** In-memory store. Every method yields first, so two runs really interleave. */
function memoryStore(msgs: Msg[], rows: Row[] = []): BulkStore & { msgs: Msg[]; rows: Row[] } {
  let n = 0
  return {
    msgs, rows,
    async dueScheduled(now) { await tick(); return msgs.filter(m => m.status === 'Scheduled' && m.scheduledAt <= now).map(m => m.id) },
    async claimStart(id) { await tick(); const m = msgs.find(x => x.id === id)!; if (m.status !== 'Scheduled') return false; m.status = 'Sending'; return true },
    async loadSend(id) { await tick(); return msgs.find(m => m.id === id)?.send ?? null },
    async markNotSent(id, reason) { await tick(); Object.assign(msgs.find(m => m.id === id)!, { status: 'NotSent', reason }) },
    async addRecipients(id, drafts) { await tick(); for (const d of drafts) rows.push({ ...d, id: `r${++n}`, sendId: id, status: 'Waiting' }) },
    async sendingIds() { await tick(); return msgs.filter(m => m.status === 'Sending').map(m => m.id) },
    async releaseStuck(before) { await tick(); let c = 0; for (const r of rows) if (r.status === 'Sending' && r.claimedAt && r.claimedAt < before) { r.status = 'Waiting'; c++ } return c },
    async waiting(id, limit) { await tick(); return rows.filter(r => r.sendId === id && r.status === 'Waiting').slice(0, limit) },
    async claimRow(rowId, now) { await tick(); const r = rows.find(x => x.id === rowId)!; if (r.status !== 'Waiting') return false; r.status = 'Sending'; r.claimedAt = now; return true },
    async finishRow(sendId, rowId, res) { await tick(); rows.find(x => x.id === rowId)!.status = res.ok ? 'Sent' : 'Failed'; const m = msgs.find(x => x.id === sendId)!; if (res.ok) m.sent++; else m.failed++ },
    async stop(id, reason) { await tick(); const m = msgs.find(x => x.id === id)!; if (m.status === 'Sending') Object.assign(m, { status: 'Stopped', reason }) },
    async finishIfDone(id) { await tick(); if (!rows.some(r => r.sendId === id && ['Waiting', 'Sending'].includes(r.status))) { const m = msgs.find(x => x.id === id)!; if (m.status === 'Sending') m.status = 'Done' } },
  }
}

const send = (id: string): SendRow => ({
  id, filters: { groups: ['cash'], agentIds: [], states: [], lgas: [], status: 'active', noSavingDays: null, pickedCustomerIds: [], pickedAgentIds: [] },
  channelMode: 'usual', smsText: 'Hello', emailSubject: 'Notice', emailBody: 'Hello all',
})
const draft = (i: number, channel: 'sms' | 'email' = 'sms', pages = 1): Draft =>
  ({ kind: 'customer', personId: `p${i}`, displayId: `CST-${i}`, name: `Ada ${i}`, channel, to: channel === 'sms' ? `0803000${i}` : `a${i}@x.ng`, body: 'Hello', pages })

function deps(store: BulkStore, o: Partial<SendDeps> = {}) {
  const sms: string[] = []
  const mail: { to: string; subject: string; html: string }[] = []
  const d: SendDeps = {
    store,
    resolve: async () => Array.from({ length: 10 }, (_, i) => draft(i)),
    pricePerPage: async () => 3,
    balance: async () => null,
    sendSMS: async to => { await tick(); sms.push(to); return { success: true } },
    sendEmail: async (to, subject, html) => { mail.push({ to, subject, html }) },
    sleep: async () => {},
    ...o,
  }
  return { d, sms, mail }
}

const now = new Date('2026-12-07T12:00:00Z')
const clock = () => now

test('claims are exclusive: two runs at once send each message once', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d, sms } = deps(store)
  await Promise.all([runDue(d, clock), runDue(d, clock)])
  assert.equal(store.rows.length, 10, 'recipients written once')
  assert.equal(sms.length, 10)
  assert.equal(new Set(sms).size, 10)
  assert.equal(store.msgs[0].status, 'Done')
  assert.equal(store.msgs[0].sent, 10)
})

test('low balance stops the whole send: nothing goes out', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d, sms } = deps(store, { balance: async () => 5 }) // 10 pages × ₦3 = ₦30
  const r = await runDue(d, clock)
  assert.equal(r.notSent, 1)
  assert.equal(sms.length, 0)
  assert.equal(store.rows.length, 0)
  assert.equal(store.msgs[0].status, 'NotSent')
  assert.equal(store.msgs[0].reason, 'KudiSMS balance too low')
})

test('enough balance, or balance unknown, sends', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d, sms } = deps(store, { balance: async () => 30 })
  await runDue(d, clock)
  assert.equal(sms.length, 10)
})

test('a send set for later is not started', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: new Date(now.getTime() + 60_000), send: send('m1'), sent: 0, failed: 0 }])
  const { d, sms } = deps(store)
  await runDue(d, clock)
  assert.equal(store.msgs[0].status, 'Scheduled')
  assert.equal(sms.length, 0)
})

test('nobody reachable on the day: not sent, with a reason', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d } = deps(store, { resolve: async () => [] })
  await runDue(d, clock)
  assert.equal(store.msgs[0].status, 'NotSent')
})

test('5 texts failing in a row stop the send and leave the rest waiting', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d } = deps(store, { sendSMS: async () => ({ success: false, error: 'No package attached to this service' }) })
  await runDue(d, clock)
  assert.equal(store.msgs[0].status, 'Stopped')
  assert.equal(store.msgs[0].failed, 5)
  assert.equal(store.rows.filter(r => r.status === 'Waiting').length, 5)
  // a stopped send isn't picked up again by the next run
  await runDue(d, clock)
  assert.equal(store.msgs[0].failed, 5)
})

test('email rows go out as the branded email with the send subject', async () => {
  const store = memoryStore([{ id: 'm1', status: 'Scheduled', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }])
  const { d, mail, sms } = deps(store, { resolve: async () => [draft(1, 'email', 0), draft(2)] })
  await runDue(d, clock)
  assert.equal(sms.length, 1)
  assert.equal(mail.length, 1)
  assert.equal(mail[0].subject, 'Notice')
  assert.match(mail[0].html, /Hello/)
  assert.match(mail[0].html, /Ada/)
})

test('a row left mid-send by a dead process is picked up again after 10 minutes', async () => {
  const rows: Row[] = [{ ...draft(1), id: 'x1', sendId: 'm1', status: 'Sending', claimedAt: new Date(now.getTime() - 11 * 60_000) }]
  const store = memoryStore([{ id: 'm1', status: 'Sending', scheduledAt: now, send: send('m1'), sent: 0, failed: 0 }], rows)
  const { d, sms } = deps(store)
  await runDue(d, clock)
  assert.equal(sms.length, 1)
  assert.equal(store.msgs[0].status, 'Done')
})
