// Reads a report download request from the query string and names the file. Pure, so the route stays thin.
import { randomInt } from 'node:crypto'
import { lagosKey } from '@/lib/cash-periods'
import type { ReportKind } from './model'
import { rangeOf, type Range } from './period'

export type ReportFormat = 'pdf' | 'xlsx'
export type ReportRequest = { kind: ReportKind; range: Range; agentId?: string; format: ReportFormat }

const KINDS: ReportKind[] = ['daily', 'period', 'redemption', 'performance', 'agent']
const FORMATS: ReportFormat[] = ['pdf', 'xlsx']
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/

export function parseReportRequest(q: URLSearchParams): { ok: true; req: ReportRequest } | { ok: false; error: string } {
  const kind = q.get('kind') as ReportKind | null
  if (!kind || !KINDS.includes(kind)) return { ok: false, error: 'Choose a report' }
  const format = (q.get('format') ?? 'pdf') as ReportFormat
  if (!FORMATS.includes(format)) return { ok: false, error: 'Unknown format' }
  const from = q.get('from')
  if (!from) return { ok: false, error: 'Choose a date' }
  const to = kind === 'daily' ? from : q.get('to') || from
  let range: Range
  try {
    range = rangeOf(from, to)
  } catch (e) {
    return { ok: false, error: e instanceof RangeError ? e.message.replace(/^Not a date.*/, 'Not a valid date') : 'Not a valid date' }
  }
  const agent = q.get('agent') || undefined
  if (agent !== undefined && !AGENT_ID.test(agent)) return { ok: false, error: 'Unknown agent' }
  if (kind === 'agent' && !agent) return { ok: false, error: 'Choose an agent' }
  return { ok: true, req: { kind, range, agentId: agent, format } }
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

/** RPT-<Lagos date>-<4 random characters>, e.g. RPT-20261204-7K2Q. */
export function newReportNo(now: Date): string {
  let tail = ''
  for (let i = 0; i < 4; i++) tail += ALPHABET[randomInt(ALPHABET.length)]
  return `RPT-${lagosKey(now).replace(/-/g, '')}-${tail}`
}

const SLUG: Record<ReportKind, string> = {
  daily: 'daily-deposit-report', period: 'period-report', redemption: 'redemption-report',
  performance: 'agent-performance-report', agent: 'agent-report',
}

export function fileName(req: ReportRequest, reportNo: string): string {
  const dates = req.range.from === req.range.to ? req.range.from : `${req.range.from}-to-${req.range.to}`
  return `vochus-${SLUG[req.kind]}-${dates}-${reportNo}.${req.format}`.replace(/[^A-Za-z0-9._-]/g, '')
}
