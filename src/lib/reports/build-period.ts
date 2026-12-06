// Weekly / monthly (or any range) report: growth, money in and out, savers and plans, income.
import { money } from '@/lib/money'
import type { FundsFigure } from './funds'
import { DEPOSIT_FEE_SOURCES, REDEMPTION_FEE_SOURCES, inRange, sum, type ReportRows } from './rows'
import { depositTotals, nairaBold, plural, scopeLabel, splitOf } from './build-common'
import { change, changeText, naira } from './format'
import { L, R, chg, int, ngn, txt, type Block, type Cell, type ReportModel } from './model'
import { dayKeysOf, isSunday, isWholeMonth, isWholeWeek, periodLabel, rangeOf, type Range } from './period'

export const REBUILT_NOTE = 'Rebuilt from transactions; no snapshot was saved for this date.'

export function fundsText(f: FundsFigure, v: number = f.total): string {
  return f.source === 'rebuilt' ? `${naira(v)} (rebuilt)` : naira(v)
}

/** Referral bonus money still owed to customers (not in Funds held: it isn't in any savings plan). Only when there is some. */
function bonusOwedBlock(rows: ReportRows): Block | null {
  const o = rows.bonusOwed
  if (!o) return null
  const pick = (b: { total: number; byAgent: Map<string, number> }) => rows.scopeAgentId ? b.byAgent.get(rows.scopeAgentId) ?? 0 : b.total
  const start = pick(o.start)
  const end = pick(o.end)
  if (start <= 0 && end <= 0) return null
  return {
    k: 'table', title: 'Referral bonuses owed to customers', columns: [L('', 3), R('Owed', 1.4)],
    rows: [[txt('At the start'), ngn(start)], [txt('At the end'), ngn(end)]],
    empty: 'Nothing owed',
  }
}

export function periodTitle(r: Range): string {
  return isWholeMonth(r) ? 'Monthly report' : isWholeWeek(r) ? 'Weekly report' : 'Period report'
}

/** Paid redemptions decided in a range. */
export const paidIn = (rows: ReportRows, r: Range) => rows.redemptions.filter((x) => x.group === 'paid' && inRange(x.decidedAt, r))

export function ledgerSum(rows: ReportRows, r: Range, party: string, sources?: string[], agentId?: string): number {
  return money(sum(rows.ledger.filter((l) => l.party === party && inRange(l.at, r) && (!sources || sources.includes(l.source)) && (!agentId || l.agentId === agentId)), (l) => l.amount))
}

function dailyBars(rows: ReportRows): Block {
  const keys = dayKeysOf(rows.range)
  const byDay = keys.map((k) => money(sum(rows.deposits.filter((d) => inRange(d.at, rangeOf(k, k))), (d) => d.amount)))
  const max = Math.max(0, ...byDay)
  const peakAt = max > 0 ? byDay.indexOf(max) : -1
  const total = sum(byDay, (v) => v)
  return {
    k: 'bars', title: 'Deposits each day', note: periodLabel(rows.range),
    bars: keys.map((k, i) => ({ label: String(Number(k.slice(8))), v: byDay[i], tone: i === peakAt ? 'peak' : isSunday(k) ? 'pale' : 'normal' })),
    average: keys.length ? total / keys.length : 0,
    legend: [
      ...(peakAt >= 0 ? [`Darkest bar: busiest day, ${periodLabel(rangeOf(keys[peakAt], keys[peakAt]))} (${naira(max)})`] : []),
      'Pale bars: Sundays',
      `Dashed line: daily average ${naira(Math.round(keys.length ? total / keys.length : 0))}`,
    ],
  }
}

function saversAndPlans(rows: ReportRows, r: Range, plansEnd: Date): number[] {
  const active = new Set(rows.plans.filter((p) => p.status === 'Active' && p.startDate < plansEnd).map((p) => p.customerId))
  return [
    active.size,
    rows.savers.filter((s) => inRange(s.createdAt, r)).length,
    rows.plans.filter((p) => inRange(p.startDate, r)).length,
    rows.plans.filter((p) => inRange(p.maturityDate, r)).length,
    paidIn(rows, r).filter((x) => x.type === 'early').length,
  ]
}

export function buildPeriod(rows: ReportRows): ReportModel {
  const { range, prev } = rows
  const t = depositTotals(rows.deposits)
  const p = depositTotals(rows.prevDeposits)
  const paid = paidIn(rows, range)
  const paidTotal = money(sum(paid, (x) => x.paid))
  const regFrom = (k?: 'cash' | 'online') => money(sum(rows.regFromSavings.filter((x) => inRange(x.at, range) && (!k || x.kind === k)), (x) => x.amount))
  const feeOf = (k: 'cash' | 'online') => money(sum(rows.deposits.filter((d) => d.kind === k), (d) => d.fee))
  const grossOf = (k?: 'cash' | 'online') => money(sum(paid.filter((x) => !k || x.kind === k), (x) => x.gross))
  const line = (label: string, c: number, o: number, signed: boolean): Cell[] => [txt(label), ngn(c, signed), ngn(o, signed), ngn(money(c + o), signed)]
  const flowRows = [
    line('Deposits', t.cash, t.online, false),
    line('Platform fees', feeOf('cash'), feeOf('online'), true),
    line('Registration fees taken', regFrom('cash'), regFrom('online'), true),
    line('Redemptions paid out', grossOf('cash'), grossOf('online'), true),
  ]
  const netCash = money(t.cash - feeOf('cash') - regFrom('cash') - grossOf('cash'))
  const netOnline = money(t.online - feeOf('online') - regFrom('online') - grossOf('online'))

  const now = saversAndPlans(rows, range, range.end)
  const before = saversAndPlans(rows, prev, prev.end)
  const behindNow = new Set(rows.plans.filter((x) => x.behind).map((x) => x.customerId)).size
  const spLabels = ['Active savers at the end', 'New savers', 'Plans opened', 'Plans matured', 'Redeemed early']

  const incomeRow = (label: string, f: (r: Range) => number): Cell[] => {
    const a = f(range)
    const b = f(prev)
    return [txt(label), ngn(a), ngn(b), chg(change(a, b))]
  }
  const regFees = (r: Range) => money(sum([...rows.registrationFees, ...rows.prevRegistrationFees].filter((x) => inRange(x.at, r)), (x) => x.amount))
  const end = rows.funds.end
  const split = splitOf(t.cash, t.online)
  const fundsChange = money(end.total - rows.funds.start.total)

  const model: ReportModel = {
    kind: 'period',
    title: periodTitle(range),
    period: periodLabel(range),
    scope: scopeLabel(rows),
    finding: t.count === 0 && paid.length === 0
      ? [{ text: 'No deposits or redemptions were recorded in this period.' }]
      : [
          nairaBold(t.total), { text: ' came in and ' }, nairaBold(paidTotal), { text: ' was paid out. Funds held are ' },
          { text: fundsText(end), bold: true },
          { text: `, ${fundsChange >= 0 ? 'up' : 'down'} ${naira(Math.abs(fundsChange))} since the start of the period. ` },
          { text: `${plural(behindNow, 'saver is', 'savers are')} behind.` },
        ],
    blocks: [
      {
        k: 'tiles',
        hero: { label: 'Deposited', value: naira(t.total), note: `${changeText(t.total, p.total)} on ${periodLabel(prev)} (${naira(p.total)})` },
        ...(split ? { split } : {}),
        tiles: [
          { label: 'Redeemed', value: naira(paidTotal), note: `${plural(paid.length, 'redemption')} paid` },
          { label: 'Funds held at the end', value: fundsText(end), note: `${fundsChange >= 0 ? '▲' : '▼'} ${naira(Math.abs(fundsChange))} since the start` },
        ],
      },
      dailyBars(rows),
      {
        k: 'cols', ratio: [1.25, 1], blocks: [
          {
            k: 'table', title: 'Money in and out', columns: [L('', 2.6), R('Cash', 1.3), R('Online', 1.3), R('Total', 1.4)],
            rows: flowRows, total: [txt('Net in minus out'), ngn(netCash), ngn(netOnline), ngn(money(netCash + netOnline))], empty: 'No money moved',
          },
          {
            k: 'table', title: 'Savers and plans', columns: [L('', 2.4), R('This period'), R('Previous')],
            rows: [...spLabels.map((l, i) => [txt(l), int(now[i]), int(before[i])]), [txt('Savers behind now'), int(behindNow), txt('—')]],
            empty: 'No savers',
          },
        ],
      },
      {
        k: 'table', title: 'Income', columns: [L('', 3), R('This period', 1.3), R('Previous', 1.3), R('Change')],
        rows: [
          incomeRow('Platform share of deposit fees', (r) => ledgerSum(rows, r, 'platform', DEPOSIT_FEE_SOURCES)),
          incomeRow('Early-redemption fees (platform share)', (r) => ledgerSum(rows, r, 'platform', REDEMPTION_FEE_SOURCES)),
          incomeRow('Registration fees', regFees),
          incomeRow('Agent commission earned', (r) => ledgerSum(rows, r, 'agent')),
          incomeRow('Interest paid to savers', (r) => money(sum(paidIn(rows, r), (x) => x.interest))),
        ],
        empty: 'No income',
      },
    ],
    footnotes: [end, rows.funds.start].some((f) => f.source === 'rebuilt') ? [REBUILT_NOTE] : [],
  }
  const owed = bonusOwedBlock(rows)
  if (owed) model.blocks.push(owed)
  return model
}
