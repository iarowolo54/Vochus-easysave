// Pieces every report builder shares, so the same figure always comes from the same code.
import { money } from '@/lib/money'
import { METHOD_LABEL, METHOD_SHORT, type DepositMethod, type SaverKind } from './classify'
import { naira, watDate, watTime } from './format'
import { L, R, int, ngn, txt, type Block, type Cell } from './model'
import { longDay } from './period'
import { sum, type AgentInfo, type DepositRow, type ReportRows } from './rows'

export function scopeLabel(rows: ReportRows): string {
  if (!rows.scopeAgentId) return 'All agents'
  const a = rows.agents.find((x) => x.id === rows.scopeAgentId)
  return a ? `${a.name}, ${a.code}` : 'One agent'
}

export function agentMap(rows: ReportRows): Map<string, AgentInfo> {
  return new Map(rows.agents.map((a) => [a.id, a]))
}

/** Whole-number shares that add up to 100; undefined when there's nothing to split. */
export function splitOf(cash: number, online: number): { cash: number; online: number } | undefined {
  const t = cash + online
  if (t <= 0) return undefined
  const c = Math.round((cash / t) * 100)
  return { cash: c, online: 100 - c }
}

export type DepositTotals = { total: number; count: number; fees: number; cash: number; cashCount: number; online: number; onlineCount: number }

export function depositTotals(ds: DepositRow[]): DepositTotals {
  const cash = ds.filter((d) => d.kind === 'cash')
  const online = ds.filter((d) => d.kind === 'online')
  return {
    total: money(sum(ds, (d) => d.amount)), count: ds.length, fees: money(sum(ds, (d) => d.fee)),
    cash: money(sum(cash, (d) => d.amount)), cashCount: cash.length,
    online: money(sum(online, (d) => d.amount)), onlineCount: online.length,
  }
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "Sunday" for a one-day previous range, else "the previous period". */
export function prevName(rows: ReportRows): string {
  return rows.prev.days === 1 ? longDay(rows.prev.from).split(',')[0] : 'the previous period'
}

const METHODS: DepositMethod[] = ['cash', 'transfer', 'agentPaid', 'card']

export function methodsTable(ds: DepositRow[]): Block {
  const rows: Cell[][] = []
  for (const m of [...METHODS, 'other' as const]) {
    const xs = ds.filter((d) => d.method === m)
    if (m === 'other' && xs.length === 0) continue
    rows.push([txt(METHOD_LABEL[m]), int(xs.length), ngn(money(sum(xs, (d) => d.amount)))])
  }
  return {
    k: 'table', title: 'How the money came in', columns: [L('Method', 3), R('Deposits'), R('Amount', 1.4)], rows,
    total: [txt('Total'), int(ds.length), ngn(money(sum(ds, (d) => d.amount)))], empty: 'No deposits',
  }
}

export type AgentDeposits = { agentId: string; cash: number; online: number; count: number; fees: number; total: number }

export function depositsByAgent(ds: DepositRow[]): AgentDeposits[] {
  const m = new Map<string, AgentDeposits>()
  for (const d of ds) {
    const r = m.get(d.agentId) ?? { agentId: d.agentId, cash: 0, online: 0, count: 0, fees: 0, total: 0 }
    r[d.kind satisfies SaverKind] = money(r[d.kind] + d.amount)
    r.count++
    r.fees = money(r.fees + d.fee)
    r.total = money(r.total + d.amount)
    m.set(d.agentId, r)
  }
  return [...m.values()].sort((a, b) => b.total - a.total || a.agentId.localeCompare(b.agentId))
}

export function agentCell(rows: ReportRows, agentId: string): Cell {
  const a = agentMap(rows).get(agentId)
  return a ? txt(a.name, a.code) : txt('Unknown agent', agentId, 'muted')
}

export function byAgentTable(rows: ReportRows, ds: DepositRow[], empty: string): Block {
  const list = depositsByAgent(ds)
  const t = depositTotals(ds)
  return {
    k: 'table', title: 'By agent', note: 'Cash column = what each agent should hand in',
    columns: [L('Agent', 3), R('Cash', 1.3), R('Online', 1.3), R('Deposits'), R('Fees'), R('Total', 1.4)],
    rows: list.map((r) => [agentCell(rows, r.agentId), ngn(r.cash), ngn(r.online), int(r.count), ngn(r.fees), ngn(r.total)]),
    total: [txt(plural(list.length, 'agent')), ngn(t.cash), ngn(t.online), int(t.count), ngn(t.fees), ngn(t.total)],
    empty, continues: true,
  }
}

export function everyDepositTable(rows: ReportRows, ds: DepositRow[], empty: string, withDate: boolean): Block {
  const agents = agentMap(rows)
  const list = [...ds].sort((a, b) => a.at.getTime() - b.at.getTime() || a.ref.localeCompare(b.ref))
  return {
    k: 'table', title: 'Every deposit', note: plural(list.length, 'row'),
    columns: [L(withDate ? 'When' : 'Time', withDate ? 1.4 : 0.8), L('Reference', 1.3), L('Customer', 2.6), L('Plan', 1.4), L('Agent', 1.2), L('Method', 1.2), R('Amount', 1.2), R('Fee')],
    rows: list.map((d) => [
      txt(withDate ? `${watDate(d.at)} ${watTime(d.at)}` : watTime(d.at)), txt(d.ref), txt(d.customerName, d.customerCode), txt(d.planLabel),
      txt(agents.get(d.agentId)?.code ?? '—'), txt(METHOD_SHORT[d.method]), ngn(d.amount), ngn(d.fee),
    ]),
    empty, continues: true,
  }
}

export const nairaBold = (v: number) => ({ text: naira(v), bold: true })
