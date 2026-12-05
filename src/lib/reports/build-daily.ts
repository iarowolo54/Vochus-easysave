// Daily deposit report: one day's money in, for growth, for checking each agent's cash, and line by line.
import { money } from '@/lib/money'
import { byAgentTable, depositTotals, everyDepositTable, methodsTable, nairaBold, plural, prevName, scopeLabel, splitOf } from './build-common'
import { changeText, naira, pctText } from './format'
import { L, R, ngn, txt, type ReportModel, type Run } from './model'
import { periodLabel } from './period'
import { inRange, sum, type ReportRows } from './rows'

export function buildDaily(rows: ReportRows): ReportModel {
  const t = depositTotals(rows.deposits)
  const prev = depositTotals(rows.prevDeposits)
  const regFromSavings = money(sum(rows.regFromSavings.filter((r) => inRange(r.at, rows.range)), (r) => r.amount))
  const newSavers = rows.savers.filter((s) => inRange(s.createdAt, rows.range))
  const regFees = money(sum(rows.registrationFees.filter((r) => inRange(r.at, rows.range)), (r) => r.amount))
  const split = splitOf(t.cash, t.online)
  const vs = changeText(t.total, prev.total)

  const finding: Run[] = t.count === 0
    ? [{ text: 'No deposits were recorded on this day.' }]
    : [
        nairaBold(t.total), { text: ' came in from ' }, { text: plural(t.count, 'deposit'), bold: true },
        { text: prev.total > 0 ? `, ${pctText(Math.abs(t.total - prev.total) / prev.total)} ${t.total >= prev.total ? 'more' : 'less'} than ${prevName(rows)}.` : '.' },
        { text: ` Cash savers brought ${split ? split.cash : 0}% of it.` },
      ]

  const cashNew = newSavers.filter((s) => s.kind === 'cash').length
  return {
    kind: 'daily',
    title: 'Daily deposit report',
    period: periodLabel(rows.range),
    scope: scopeLabel(rows),
    finding,
    blocks: [
      {
        k: 'tiles',
        hero: { label: 'Total deposited', value: naira(t.total), note: `${plural(t.count, 'deposit')} · ${vs} on ${prevName(rows)}` },
        ...(split ? { split } : {}),
        tiles: [
          { label: 'Cash savers', value: naira(t.cash), note: plural(t.cashCount, 'deposit'), dot: 'cash' },
          { label: 'Online savers', value: naira(t.online), note: plural(t.onlineCount, 'deposit'), dot: 'online' },
        ],
      },
      {
        k: 'cols', ratio: [1, 1], blocks: [
          methodsTable(rows.deposits),
          {
            k: 'table', title: 'Where it went',
            note: `${plural(newSavers.length, 'new saver')} (${cashNew} cash, ${newSavers.length - cashNew} online) · ${naira(regFees)} registration fees received`,
            columns: [L('Item', 3), R('Amount', 1.4)],
            rows: [
              [txt('Platform fees taken'), ngn(t.fees)],
              [txt('Registration fees taken from savings'), ngn(regFromSavings)],
              [txt('Net into savings plans'), ngn(money(t.total - t.fees - regFromSavings))],
            ],
            total: [txt('Deposited'), ngn(t.total)], empty: 'No deposits',
          },
        ],
      },
      byAgentTable(rows, rows.deposits, 'No deposits on this day'),
      everyDepositTable(rows, rows.deposits, 'No deposits on this day', false),
    ],
    footnotes: [],
  }
}
