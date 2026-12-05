//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-request.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileName, newReportNo, parseReportRequest } from '../src/lib/reports/request'

const q = (s: string) => new URLSearchParams(s)
const err = (s: string) => {
  const r = parseReportRequest(q(s))
  assert.equal(r.ok, false, s)
  return r.ok ? '' : r.error
}

test('a daily report with only "from" covers that one day, as a PDF', () => {
  const r = parseReportRequest(q('kind=daily&from=2026-12-03'))
  assert.ok(r.ok)
  assert.deepEqual([r.req.kind, r.req.range.from, r.req.range.to, r.req.format, r.req.agentId], ['daily', '2026-12-03', '2026-12-03', 'pdf', undefined])
})

test('a daily report is always one day', () => {
  const r = parseReportRequest(q('kind=daily&from=2026-12-01&to=2026-12-03'))
  assert.ok(r.ok)
  assert.equal(r.req.range.days, 1)
})

test('bad requests are refused with a reason', () => {
  assert.match(err(''), /report/i)
  assert.match(err('kind=nope&from=2026-12-03'), /report/i)
  assert.match(err('kind=period'), /date/i)
  assert.match(err('kind=period&from=2026-12-03&to=2026-12-01'), /before/i)
  assert.match(err('kind=period&from=2026-01-01&to=2027-03-01'), /366/)
  assert.match(err('kind=period&from=2026-02-30&to=2026-03-01'), /date/i)
  assert.match(err('kind=agent&from=2026-11-01&to=2026-11-30'), /agent/i)
  assert.match(err('kind=period&from=2026-11-01&to=2026-11-30&format=doc'), /format/i)
  assert.match(err('kind=period&from=2026-11-01&to=2026-11-30&agent=' + 'x'.repeat(80)), /agent/i)
})

test('agent and Excel', () => {
  const r = parseReportRequest(q('kind=agent&from=2026-11-01&to=2026-11-30&agent=ckabc123&format=xlsx'))
  assert.ok(r.ok)
  assert.deepEqual([r.req.agentId, r.req.format], ['ckabc123', 'xlsx'])
})

test('report numbers and file names', () => {
  const n = newReportNo(new Date('2026-12-04T23:30:00Z'))
  assert.match(n, /^RPT-20261205-[A-Z0-9]{4}$/)
  assert.notEqual(newReportNo(new Date()), newReportNo(new Date()))
  const r = parseReportRequest(q('kind=period&from=2026-11-01&to=2026-11-30&format=xlsx'))
  assert.ok(r.ok)
  assert.equal(fileName(r.req, 'RPT-20261205-AB12'), 'vochus-period-report-2026-11-01-to-2026-11-30-RPT-20261205-AB12.xlsx')
  const d = parseReportRequest(q('kind=daily&from=2026-12-03'))
  assert.ok(d.ok)
  assert.equal(fileName(d.req, 'RPT-1'), 'vochus-daily-deposit-report-2026-12-03-RPT-1.pdf')
})
