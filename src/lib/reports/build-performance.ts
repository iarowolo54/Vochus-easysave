// Agent performance (ranked by amount collected, new savers beside it) and the one-agent report it pages through.
import { money } from '@/lib/money'
import { lagosKey } from '@/lib/cash-periods'
import { agentCell, depositTotals, everyDepositTable, nairaBold, plural, scopeLabel, splitOf } from './build-common'
import { REBUILT_NOTE, fundsText, ledgerSum, paidIn } from './build-period'
import { changeText, naira, pctText, watDate } from './format'
import { L, R, bar, int, ngn, txt, type Block, type ReportModel, type Run } from './model'
import { periodLabel, workingDays } from './period'
import { inRange, sum, type ReportRows } from './rows'

export const BEHIND_RED_AT = 30
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export type AgentRank = { agentId: string; collected: number; newSavers: number; savers: number; behind: number; daysWorked: number; commission: number }

export function rankAgents(rows: ReportRows): AgentRank[] {
  return rows.agents.map((a) => {
    const deps = rows.deposits.filter((d) => d.agentId === a.id)
    const days = new Set(rows.deposits.filter((d) => d.collectorId === a.id).map((d) => lagosKey(d.at)))
    const plans = rows.plans.filter((p) => p.agentId === a.id)
    return {
      agentId: a.id,
      collected: money(sum(deps, (d) => d.amount)),
      newSavers: rows.savers.filter((s) => s.agentId === a.id && inRange(s.createdAt, rows.range)).length,
      savers: new Set(plans.filter((p) => p.status === 'Active').map((p) => p.customerId)).size,
      behind: new Set(plans.filter((p) => p.behind).map((p) => p.customerId)).size,
      daysWorked: days.size,
      commission: ledgerSum(rows, rows.range, 'agent', undefined, a.id),
    }
  }).sort((x, y) => y.collected - x.collected || y.newSavers - x.newSavers || codeOf(rows, x.agentId).localeCompare(codeOf(rows, y.agentId)))
}

const codeOf = (rows: ReportRows, id: string) => rows.agents.find((a) => a.id === id)?.code ?? id
const ordinal = (n: number) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

function agentBlocks(rows: ReportRows, agentId: string): Block[] {
  const a = rows.agents.find((x) => x.id === agentId)
  const ranks = rankAgents(rows)
  const me = ranks.find((r) => r.agentId === agentId)
  const all = depositTotals(rows.deposits)
  const deps = rows.deposits.filter((d) => d.agentId === agentId)
  const t = depositTotals(deps)
  const prevT = depositTotals(rows.prevDeposits.filter((d) => d.agentId === agentId))
  const savers = rows.savers.filter((s) => s.agentId === agentId)
  const plans = rows.plans.filter((p) => p.agentId === agentId)
  const activeIds = new Set(plans.filter((p) => p.status === 'Active').map((p) => p.customerId))
  const active = savers.filter((s) => activeIds.has(s.id))
  const newOnes = savers.filter((s) => inRange(s.createdAt, rows.range)).length
  const paid = paidIn(rows, rows.range).filter((x) => x.agentId === agentId)
  const fundsEnd = rows.funds.end.byAgent.get(agentId) ?? { cash: 0, online: 0 }
  const saverById = new Map(savers.map((s) => [s.id, s]))
  const listed = plans.filter((p) => p.status !== 'Redeemed')
    .sort((x, y) => (saverById.get(x.customerId)?.name ?? '').localeCompare(saverById.get(y.customerId)?.name ?? '') || x.id.localeCompare(y.id))
  const split = splitOf(t.cash, t.online)
  const joined = a ? `${MONTHS[a.joined.getUTCMonth()]} ${a.joined.getUTCFullYear()}` : '—'

  return [
    { k: 'profile', name: a?.name ?? 'Unknown agent', id: a?.code ?? agentId, line: `${a?.code ?? agentId} · Agent since ${joined}${a?.location ? ` · ${a.location}` : ''}`, rank: me ? `${ordinal(ranks.indexOf(me) + 1)} of ${ranks.length}` : '—' },
    {
      k: 'tiles',
      hero: { label: 'Collected', value: naira(t.total), note: `${changeText(t.total, prevT.total)} on ${periodLabel(rows.prev)} · ${all.total > 0 ? pctText(t.total / all.total) : '0%'} of all deposits` },
      ...(split ? { split } : {}),
      tiles: [
        { label: 'Savers', value: active.length.toLocaleString('en-US'), note: `${active.filter((s) => s.kind === 'cash').length} cash · ${active.filter((s) => s.kind === 'online').length} online · ${newOnes} new` },
        { label: 'Funds held at the end', value: fundsText(rows.funds.end, money(fundsEnd.cash + fundsEnd.online)), note: `${naira(fundsEnd.cash)} cash · ${naira(fundsEnd.online)} online` },
      ],
    },
    {
      k: 'cols', ratio: [1, 1], blocks: [
        {
          k: 'table', title: 'Money', columns: [L('', 2.4), R('Amount', 1.3)],
          rows: [
            [txt('Cash collected'), ngn(t.cash)], [txt('Online deposits'), ngn(t.online)],
            [txt('Redemptions paid'), ngn(money(sum(paid, (x) => x.paid)))], [txt('Commission earned'), ngn(me?.commission ?? 0)],
            [txt('Withdrawn by agent'), ngn(money(sum(rows.withdrawals.filter((w) => w.agentId === agentId), (w) => w.amount)))],
            [txt('Wallet balance now'), ngn(a?.walletBalance ?? 0)],
          ],
          empty: 'Nothing',
        },
        {
          k: 'table', title: 'Savers', columns: [L('', 2.4), R('Count', 1.3)],
          rows: [
            [txt('Active plans'), int(plans.filter((p) => p.status === 'Active').length)],
            [txt('Plans matured'), int(plans.filter((p) => inRange(p.maturityDate, rows.range)).length)],
            [txt('Redeemed early'), int(paid.filter((x) => x.type === 'early').length)],
            [txt('Savers behind now'), int(me?.behind ?? 0)],
            [txt('Days worked'), txt(`${me?.daysWorked ?? 0} / ${workingDays(rows.range)}`)],
            [txt('Registration fee still owed'), txt(plural(savers.filter((s) => s.registrationFeeOwed > 0).length, 'saver'))],
          ],
          empty: 'Nothing',
        },
      ],
    },
    {
      k: 'table', title: 'Customers', note: plural(listed.length, 'plan'),
      columns: [L('Customer', 2.6), L('Type', 0.9), L('Plan', 1.4), R('Balance', 1.3), L('Last deposit', 1.2), R('Days behind', 1.1)],
      rows: listed.map((p) => {
        const s = saverById.get(p.customerId)
        return [txt(s?.name ?? '—', s?.code), txt(p.kind === 'cash' ? 'Cash' : 'Online'), txt(p.label), ngn(p.balance), txt(p.lastDeposit ? watDate(p.lastDeposit) : 'None yet'), int(p.behindDays, p.behind ? 'red' : undefined)]
      }),
      empty: 'No open plans', continues: true,
    },
    everyDepositTable(rows, deps, 'No deposits in this period', true),
  ]
}

export function buildAgent(rows: ReportRows, agentId: string): ReportModel {
  const a = rows.agents.find((x) => x.id === agentId)
  const t = depositTotals(rows.deposits.filter((d) => d.agentId === agentId))
  const ranks = rankAgents(rows)
  const me = ranks.find((r) => r.agentId === agentId)
  const first = a?.name.split(' ')[0] ?? 'This agent'
  const finding: Run[] = t.count === 0
    ? [{ text: `${first} recorded no deposits in this period.` }]
    : [
        { text: `${first} collected ` }, nairaBold(t.total),
        { text: me && ranks.indexOf(me) === 0 ? ', the most of any agent,' : `, ${ordinal(ranks.indexOf(me!) + 1)} of ${ranks.length} agents,` },
        { text: ` and worked ${me?.daysWorked ?? 0} of ${workingDays(rows.range)} working days. ` },
        { text: 'Savers behind: ' }, { text: `${me?.behind ?? 0} of ${(me?.savers ?? 0).toLocaleString('en-US')}`, bold: true }, { text: '.' },
      ]
  return {
    kind: 'agent', title: 'Agent report', period: periodLabel(rows.range), scope: scopeLabel({ ...rows, scopeAgentId: agentId }),
    finding, blocks: agentBlocks(rows, agentId), footnotes: rows.funds.end.source === 'rebuilt' ? [REBUILT_NOTE] : [],
  }
}

export function buildPerformance(rows: ReportRows): ReportModel {
  const ranks = rankAgents(rows)
  const total = money(sum(ranks, (r) => r.collected))
  const max = Math.max(0, ...ranks.map((r) => r.collected))
  const wd = workingDays(rows.range)
  const name = (id: string) => rows.agents.find((a) => a.id === id)?.name ?? id
  const top = ranks[0]
  const mostNew = [...ranks].sort((a, b) => b.newSavers - a.newSavers)[0]
  const mostBehind = [...ranks].sort((a, b) => b.behind - a.behind)[0]
  const topN = Math.min(5, ranks.length)
  const topShare = total > 0 ? sum(ranks.slice(0, topN), (r) => r.collected) / total : 0
  const red = ranks.filter((r) => r.behind >= BEHIND_RED_AT)

  const finding: Run[] = total === 0
    ? [{ text: 'No deposits were recorded in this period.' }]
    : [
        { text: topN === 1 ? 'The top agent collected ' : `The top ${topN} agents collected ` }, { text: pctText(topShare), bold: true }, { text: ' of all deposits. ' },
        { text: red.length ? `${plural(red.length, 'agent has', 'agents have')} ${BEHIND_RED_AT} or more savers behind: ${red.map((r) => name(r.agentId)).join(', ')}.` : `No agent has ${BEHIND_RED_AT} or more savers behind.` },
      ]

  const blocks: Block[] = [
    {
      k: 'tiles',
      hero: top && top.collected > 0
        ? { label: 'Top collector', value: name(top.agentId), note: `${naira(top.collected)} · ${pctText(top.collected / total)} of all deposits` }
        : { label: 'Top collector', value: '—', note: 'No deposits' },
      tiles: [
        { label: 'Most new savers', value: mostNew && mostNew.newSavers > 0 ? name(mostNew.agentId) : '—', note: plural(mostNew?.newSavers ?? 0, 'new saver') },
        { label: 'Most savers behind', value: mostBehind && mostBehind.behind > 0 ? name(mostBehind.agentId) : '—', note: `${plural(mostBehind?.behind ?? 0, 'saver')} behind` },
      ],
    },
    {
      k: 'table', title: 'Ranked by amount collected', note: periodLabel(rows.range),
      columns: [R('#', 0.4), L('Agent', 2.6), L('', 1.2), R('Collected', 1.3), R('New savers'), R('Savers', 0.8), R('Behind', 0.8), R('Days worked', 1.3), R('Commission', 1.2)],
      rows: ranks.map((r, i) => [int(i + 1), agentCell(rows, r.agentId), bar(max > 0 ? r.collected / max : 0), ngn(r.collected), int(r.newSavers), int(r.savers), int(r.behind, r.behind >= BEHIND_RED_AT ? 'red' : undefined), txt(`${r.daysWorked} / ${wd}`), ngn(r.commission)]),
      total: [txt(''), txt(plural(ranks.length, 'agent')), txt(''), ngn(total), int(sum(ranks, (r) => r.newSavers)), int(sum(ranks, (r) => r.savers)), int(sum(ranks, (r) => r.behind)), txt(''), ngn(money(sum(ranks, (r) => r.commission)))],
      empty: 'No agents', continues: true,
    },
    {
      k: 'note', title: 'How to read this.',
      text: `Collected = cash and online deposits into the plans of the agent’s savers. Behind = savers whose plan is running with nothing paid for a whole period plus 3 days; red from ${BEHIND_RED_AT}. Days worked = days with at least one collection, out of ${wd} working days (Monday to Saturday). A page for each agent follows.`,
    },
  ]
  for (const r of ranks) blocks.push({ k: 'pageBreak' }, ...agentBlocks(rows, r.agentId))
  return {
    kind: 'performance', title: 'Agent performance report', period: periodLabel(rows.range), scope: rows.scopeAgentId ? scopeLabel(rows) : `All ${plural(ranks.length, 'agent')}`,
    finding, blocks, footnotes: rows.funds.end.source === 'rebuilt' ? [REBUILT_NOTE] : [],
  }
}
