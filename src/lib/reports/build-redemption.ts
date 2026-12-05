// Redemption report: what was paid, what's waiting, fees, by agent, and every request.
import { money } from '@/lib/money'
import { agentCell, nairaBold, plural, scopeLabel, splitOf } from './build-common'
import { short, naira, watDate } from './format'
import { L, R, int, ngn, txt, type Cell, type ReportModel } from './model'
import { periodLabel } from './period'
import { inRange, sum, type RedemptionRow, type ReportRows } from './rows'

const DAY = 86_400_000
const STATUS: Record<RedemptionRow['group'], string> = { paid: 'Paid', waiting: 'Waiting', rejected: 'Rejected or cancelled', other: 'Other' }

export function buildRedemption(rows: ReportRows): ReportModel {
  const { range } = rows
  const mine = (x: RedemptionRow) => !rows.scopeAgentId || x.agentId === rows.scopeAgentId
  const all = rows.redemptions.filter(mine)
  const paid = all.filter((x) => x.group === 'paid' && inRange(x.decidedAt, range))
  const waiting = all.filter((x) => x.group === 'waiting' && x.requestedAt < range.end)
  const rejected = all.filter((x) => x.group === 'rejected' && inRange(x.decidedAt, range))
  const listed = all.filter((x) => inRange(x.requestedAt, range) || inRange(x.decidedAt, range))
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime() || a.ref.localeCompare(b.ref))

  const tot = (xs: RedemptionRow[], f: (x: RedemptionRow) => number) => money(sum(xs, f))
  const paidTotal = tot(paid, (x) => x.paid)
  const avgDays = paid.length ? sum(paid, (x) => (x.decidedAt!.getTime() - x.requestedAt.getTime()) / DAY) / paid.length : 0
  const oldest = waiting.length ? waiting.reduce((a, b) => (a.requestedAt < b.requestedAt ? a : b)) : null
  const feeAll = tot(paid, (x) => x.fee)
  const split = splitOf(tot(paid.filter((x) => x.kind === 'cash'), (x) => x.paid), tot(paid.filter((x) => x.kind === 'online'), (x) => x.paid))
  const feeAgents = tot(paid, (x) => x.feeAgent)

  const typeRow = (label: string, xs: RedemptionRow[]): Cell[] => [txt(label), int(xs.length), ngn(tot(xs, (x) => x.gross)), ngn(tot(xs, (x) => x.fee)), ngn(tot(xs, (x) => x.paid))]
  const methodRow = (label: string, xs: RedemptionRow[]): Cell[] => [txt(label), int(xs.length), ngn(tot(xs, (x) => x.paid))]
  const cash = paid.filter((x) => x.method === 'cash')
  const bank = paid.filter((x) => x.method === 'transfer')

  const agentIds = [...new Set([...paid, ...waiting].map((x) => x.agentId))]
  const byAgent = agentIds.map((id) => {
    const p = paid.filter((x) => x.agentId === id)
    return { id, paid: p.length, amount: tot(p, (x) => x.paid), waiting: waiting.filter((x) => x.agentId === id).length, early: p.filter((x) => x.type === 'early').length }
  }).sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id))

  return {
    kind: 'redemption',
    title: 'Redemption report',
    period: periodLabel(range),
    scope: scopeLabel(rows),
    finding: paid.length === 0 && waiting.length === 0
      ? [{ text: 'No redemptions were paid or waiting in this period.' }]
      : [
          { text: plural(paid.length, 'redemption'), bold: true }, { text: ' paid ' }, nairaBold(paidTotal),
          { text: `, ${paid.filter((x) => x.type === 'matured').length} of them matured plans. ` },
          { text: plural(waiting.length, 'request'), bold: true },
          { text: waiting.length ? ` worth ${short(tot(waiting, (x) => x.paid))} ${waiting.length === 1 ? 'is' : 'are'} still waiting; the oldest was asked for on ${watDate(oldest!.requestedAt)}.` : ' are waiting.' },
        ],
    blocks: [
      {
        k: 'tiles',
        hero: { label: 'Paid out', value: naira(paidTotal), note: `${plural(paid.length, 'redemption')} · ${avgDays.toFixed(1)} days from request to payout on average` },
        ...(split ? { split } : {}),
        tiles: [
          { label: 'Waiting', value: naira(tot(waiting, (x) => x.paid)), note: oldest ? `${plural(waiting.length, 'request')} · oldest from ${watDate(oldest.requestedAt)}` : 'None' },
          { label: 'Rejected or cancelled', value: plural(rejected.length, 'request'), note: `${naira(tot(rejected, (x) => x.paid))} asked for` },
        ],
      },
      {
        k: 'cols', ratio: [1.5, 1], blocks: [
          {
            k: 'table', title: 'Matured vs early', columns: [L('', 1.4), R('Count'), R('Gross', 1.3), R('Fee'), R('Paid', 1.3)],
            rows: [typeRow('Matured', paid.filter((x) => x.type === 'matured')), typeRow('Early', paid.filter((x) => x.type === 'early'))],
            total: typeRow('Total', paid), empty: 'Nothing paid',
          },
          {
            k: 'table', title: 'How it was paid', columns: [L('', 2), R('Count'), R('Paid', 1.3)],
            rows: [methodRow('Cash by agent', cash), methodRow('Bank transfer', bank)], total: methodRow('Total', paid), empty: 'Nothing paid',
          },
        ],
      },
      {
        k: 'cols', ratio: [1, 2], blocks: [
          {
            k: 'table', title: 'Early-redemption fees', columns: [L('', 2), R('Amount', 1.3)],
            rows: [[txt('Charged'), ngn(feeAll)], [txt('Platform share'), ngn(money(feeAll - feeAgents))], [txt('Agents’ share'), ngn(feeAgents)]],
            empty: 'No fees',
          },
          {
            k: 'table', title: 'By agent', columns: [L('Agent', 3), R('Paid'), R('Amount', 1.4), R('Waiting'), R('Early')],
            rows: byAgent.map((a) => [agentCell(rows, a.id), int(a.paid), ngn(a.amount), int(a.waiting), int(a.early)]),
            total: [txt(plural(byAgent.length, 'agent')), int(paid.length), ngn(paidTotal), int(waiting.length), int(paid.filter((x) => x.type === 'early').length)],
            empty: 'No redemptions', continues: true,
          },
        ],
      },
      {
        k: 'table', title: 'Every redemption', note: plural(listed.length, 'row'),
        columns: [L('Asked', 0.8), L('Reference', 1.2), L('Customer', 2.4), L('Type', 0.9), R('Gross', 1.1), R('Fee', 0.9), R('Paid', 1.1), L('Method', 1.1), L('Status', 1.3), L('Approved by', 1.3)],
        rows: listed.map((x) => [
          txt(watDate(x.requestedAt)), txt(x.ref), txt(x.customerName, x.customerCode), txt(x.type === 'early' ? 'Early' : 'Matured'),
          ngn(x.gross), ngn(x.fee), ngn(x.paid), txt(x.method === 'cash' ? 'Cash' : 'Transfer'), txt(STATUS[x.group]), txt(x.approvedBy),
        ]),
        empty: 'No redemptions in this period', continues: true,
      },
    ],
    footnotes: [],
  }
}
