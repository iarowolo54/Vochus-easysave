//   NEXTAUTH_SECRET=test npx tsx --test tests/reports-xlsx.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { renderXlsx } from '../src/lib/reports/xlsx'
import { buildPeriod } from '../src/lib/reports/build-period'
import { buildDaily } from '../src/lib/reports/build-daily'
import { buildPerformance } from '../src/lib/reports/build-performance'
import { rangeOf } from '../src/lib/reports/period'
import { fixture } from './helpers/report-fixture'

const meta = { reportNo: 'RPT-TEST-0001', generatedBy: 'Test Admin', generatedAt: new Date('2026-12-05T08:00:00Z') }

async function open(buf: Buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buf as unknown as ArrayBuffer)
  return wb
}

test('a summary sheet and one sheet per table, money as numbers, totals as formulas', async () => {
  const wb = await open(await renderXlsx(buildDaily(fixture(rangeOf('2026-11-02', '2026-11-02'))), meta))
  const names = wb.worksheets.map((w) => w.name)
  assert.deepEqual(names, ['Summary', 'How the money came in', 'Where it went', 'By agent', 'Every deposit'])
  const summary = wb.getWorksheet('Summary')!
  const flat = summary.getSheetValues().flat().map(String)
  assert.ok(flat.includes('RPT-TEST-0001'))
  assert.ok(flat.includes('Daily deposit report'))

  const ba = wb.getWorksheet('By agent')!
  assert.deepEqual((ba.getRow(1).values as unknown[]).slice(1), ['Agent', 'Agent ID', 'Cash', 'Online', 'Deposits', 'Fees', 'Total'])
  assert.equal(ba.getCell('A2').value, 'Adebayo Okafor')
  assert.equal(ba.getCell('B2').value, 'AGT-2')
  assert.equal(typeof ba.getCell('D2').value, 'number')
  const total = ba.getCell('G4').value as { formula: string; result: number }
  assert.equal(total.formula, 'SUM(G2:G3)')
  assert.equal(total.result, 23500)
  assert.match(ba.getCell('C2').numFmt, /₦/)
  assert.equal(ba.views[0]?.state, 'frozen')
})

test('outflows are negative numbers; bars become a day-by-day sheet', async () => {
  const wb = await open(await renderXlsx(buildPeriod(fixture()), meta))
  const mio = wb.getWorksheet('Money in and out')!
  assert.equal(mio.getCell('D3').value, -1510)
  const days = wb.getWorksheet('Deposits each day')!
  assert.equal(days.rowCount, 31)
  assert.equal(days.getCell('B3').value, 23500)
})

test('agent pages get their own sheets, named by agent', async () => {
  const wb = await open(await renderXlsx(buildPerformance(fixture()), meta))
  const names = wb.worksheets.map((w) => w.name)
  assert.ok(names.includes('Ranked by amount collected'))
  assert.ok(names.includes('AGT-2 Money'))
  assert.ok(names.includes('AGT-1 Customers'))
  assert.ok(names.every((n) => n.length <= 31))
  assert.equal(new Set(names).size, names.length)
})
