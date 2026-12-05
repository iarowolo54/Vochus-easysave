//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-pdf.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderPdf } from '../src/lib/reports/pdf'
import { buildPeriod } from '../src/lib/reports/build-period'
import { buildPerformance } from '../src/lib/reports/build-performance'
import { L, R, int, ngn, txt, type ReportModel } from '../src/lib/reports/model'
import { fixture } from './helpers/report-fixture'

const meta = { reportNo: 'RPT-TEST-0001', generatedBy: 'Test Admin', generatedAt: new Date('2026-12-05T08:00:00Z') }
const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length

function model(rows: number): ReportModel {
  return {
    kind: 'daily', title: 'Daily deposit report', period: 'Thursday, 3 December 2026', scope: 'All agents',
    finding: [{ text: '₦1,240,500', bold: true }, { text: ' came in.' }],
    blocks: [
      { k: 'tiles', hero: { label: 'Total deposited', value: '₦1,240,500', note: '253 deposits · ▲ 8.0% on Wednesday' }, split: { cash: 73, online: 27 }, tiles: [{ label: 'Cash savers', value: '₦910,000', note: '212 deposits', dot: 'cash' }] },
      {
        k: 'table', title: 'Every deposit', columns: [L('Reference'), L('Customer', 2), R('Deposits'), R('Amount')],
        rows: Array.from({ length: rows }, (_, i) => [txt(`SV-${i}`), txt('Bisi Adeyemi', 'CST-31044'), int(i), ngn(1000 + i)]),
        total: [txt('Total'), txt(''), int(rows), ngn(rows * 1000)], empty: 'No deposits on this day', continues: true,
      },
    ],
    footnotes: ['Rebuilt from transactions; no snapshot was saved for this date.'],
  }
}

test('a PDF with the report number in its details and the Inter font embedded', async () => {
  const b = await renderPdf(model(3), meta, { compress: false })
  assert.equal(b.subarray(0, 5).toString(), '%PDF-')
  const s = b.toString('latin1')
  assert.match(s, /RPT-TEST-0001/)
  assert.match(s, /Inter/)
  assert.match(s, /\/FontFile2/)
  assert.equal(pages(b), 1)
})

test('a long list runs over several pages quickly', async () => {
  const t0 = Date.now()
  const b = await renderPdf(model(2000), meta, { compress: false })
  assert.ok(pages(b) > 10, `pages: ${pages(b)}`)
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`)
})

test('an empty report is one page', async () => {
  assert.equal(pages(await renderPdf(model(0), meta, { compress: false })), 1)
})

test('every real report renders', async () => {
  for (const m of [buildPeriod(fixture()), buildPerformance(fixture())]) {
    const b = await renderPdf(m, meta)
    assert.equal(b.subarray(0, 5).toString(), '%PDF-')
  }
  assert.ok(pages(await renderPdf(buildPerformance(fixture()), meta, { compress: false })) >= 3) // ranking + one page per agent
})
