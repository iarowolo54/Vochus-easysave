'use client'

import { useEffect, useMemo, useState } from 'react'
import DatePicker from '@/components/ui/DatePicker'
import { Icons } from '@/components/ui/icons'
import { lagosKey } from '@/lib/cash-periods'
import type { ReportKind } from '@/lib/reports/model'
import { presetRange, MAX_RANGE_DAYS, type Preset } from '@/lib/reports/period'
import { InlineError, PageHeader, useToast } from '../_components/admin-ui'

type AgentOption = { id: string; code: string; name: string }
type Format = 'pdf' | 'xlsx'
type PeriodChoice = Preset | 'pick'

const REPORTS: { kind: ReportKind; title: string; text: string }[] = [
  { kind: 'daily', title: 'Daily deposits', text: 'Every deposit on one day, by agent and by method. Use it to check the cash each agent hands in.' },
  { kind: 'period', title: 'Weekly or monthly summary', text: 'Money in and out, savers, funds held and income for a week, a month or any dates.' },
  { kind: 'redemption', title: 'Redemptions', text: 'What was paid out, what is waiting and what was not paid.' },
  { kind: 'performance', title: 'Agent performance', text: 'Every agent ranked by amount collected, with new savers, then a page for each agent.' },
  { kind: 'agent', title: 'One agent', text: 'One agent’s collections, savers and customers.' },
]

const DAY_PRESETS: { value: PeriodChoice; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: 'pick', label: 'Pick a day' },
]
const RANGE_PRESETS: { value: PeriodChoice; label: string }[] = [
  { value: 'this-week', label: 'This week' }, { value: 'last-week', label: 'Last week' },
  { value: 'this-month', label: 'This month' }, { value: 'last-month', label: 'Last month' }, { value: 'pick', label: 'Pick dates' },
]

const KINDS = REPORTS.map((r) => r.kind)
const dayText = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

async function errorOf(res: Response, fallback: string) {
  const d = await res.json().catch(() => ({})) as { error?: string }
  return d.error ?? fallback
}

export default function ReportDownloads({ initialReport, initialAgent }: { initialReport?: string; initialAgent?: string }) {
  const today = lagosKey(new Date())
  const [kind, setKind] = useState<ReportKind>(KINDS.includes(initialReport as ReportKind) ? initialReport as ReportKind : 'daily')
  const [choice, setChoice] = useState<PeriodChoice>('yesterday')
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [oneAgent, setOneAgent] = useState(!!initialAgent)
  const [agentId, setAgentId] = useState(initialAgent ?? '')
  const [filter, setFilter] = useState('')
  const [agents, setAgents] = useState<AgentOption[] | null>(null)
  const [agentsFailed, setAgentsFailed] = useState(false)
  const [busy, setBusy] = useState<Format | null>(null)
  const [toastNode, toast] = useToast()

  const isDaily = kind === 'daily'
  const presets = isDaily ? DAY_PRESETS : RANGE_PRESETS
  const needsAgent = kind === 'agent'
  const canScope = kind === 'daily' || kind === 'period' || kind === 'redemption'
  const scoped = needsAgent || (canScope && oneAgent)

  function pickKind(k: ReportKind) {
    setKind(k)
    const dayPreset = choice === 'today' || choice === 'yesterday'
    if (k === 'daily' && !dayPreset && choice !== 'pick') setChoice('yesterday')
    if (k !== 'daily' && dayPreset) setChoice('last-month')
    if (k === 'daily' && choice === 'pick') setTo(from)
  }

  // A report opened from an agent's page starts on last month.
  useEffect(() => { if (initialReport && initialReport !== 'daily') setChoice('last-month') }, [initialReport])

  async function loadAgents() {
    setAgentsFailed(false)
    try {
      const res = await fetch('/api/admin/business-reports/agents')
      if (!res.ok) throw new Error()
      const d = await res.json() as { agents?: AgentOption[] }
      setAgents(d.agents ?? [])
    } catch {
      setAgentsFailed(true)
    }
  }
  useEffect(() => { if (scoped && agents === null) loadAgents() }, [scoped, agents])

  const range = useMemo(() => {
    if (choice !== 'pick') { const r = presetRange(choice, new Date()); return { from: r.from, to: r.to } }
    return { from, to: isDaily ? from : to }
  }, [choice, from, to, isDaily])

  const rangeError = range.to < range.from ? 'The end date is before the start date.'
    : daysBetween(range.from, range.to) > MAX_RANGE_DAYS ? `A report can cover at most ${MAX_RANGE_DAYS} days.` : ''
  const agentError = scoped && !agentId ? 'Choose an agent.' : ''

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const list = agents ?? []
    return q ? list.filter((a) => a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q) || a.id === agentId) : list
  }, [agents, filter, agentId])
  const chosen = agents?.find((a) => a.id === agentId)

  const covers = `${range.from === range.to ? dayText(range.from) : `${dayText(range.from)} – ${dayText(range.to)}`} · ${scoped ? chosen ? `${chosen.name}, ${chosen.code}` : 'One agent' : 'All agents'}`

  async function download(format: Format) {
    if (rangeError || agentError) { toast(rangeError || agentError, 'error'); return }
    setBusy(format)
    try {
      const q = new URLSearchParams({ kind, from: range.from, to: range.to, format })
      if (scoped) q.set('agent', agentId)
      const res = await fetch(`/api/admin/business-reports?${q}`)
      if (!res.ok) { toast(await errorOf(res, 'The report wasn’t made. Try again.'), 'error'); return }
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `vochus-report.${format}`
      const url = URL.createObjectURL(await res.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast('Report downloaded', 'success')
    } catch {
      toast('No connection. Check your internet and try again.', 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <PageHeader title="Reports" sub="Designed PDF reports for the office, the owner and the accountant, with the same figures in Excel." />

      <div>
      <section className="card rd-card" aria-label="Make a report">
        <fieldset className="rd-step">
          <legend className="rd-legend">Report</legend>
          <div className="rd-options">
            {REPORTS.map((r) => (
              <button key={r.kind} type="button" className={`rd-option${kind === r.kind ? ' is-on' : ''}`} aria-pressed={kind === r.kind} onClick={() => pickKind(r.kind)}>
                <span className="rd-radio" aria-hidden="true">{kind === r.kind && <Icons.check size={16} />}</span>
                <span>
                  <span className="rd-option-title">{r.title}</span>
                  <span className="rd-option-text">{r.text}</span>
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="rd-step">
          <legend className="rd-legend">{isDaily ? 'Day' : 'Period'}</legend>
          <div className="ch-chips">
            {presets.map((p) => (
              <button key={p.value} type="button" className={`chip${choice === p.value ? ' is-on' : ''}`} aria-pressed={choice === p.value} onClick={() => {
                if (p.value === 'pick' && choice !== 'pick') { setFrom(range.from); setTo(range.to) }
                setChoice(p.value)
              }}>{p.label}</button>
            ))}
          </div>
          {choice === 'pick' && (
            <div className="rd-dates">
              <div className="rd-date">
                <span className="a-label" id="rd-from-l">{isDaily ? 'Day' : 'From'}</span>
                <DatePicker id="rd-from" ariaLabel={isDaily ? 'Day' : 'From'} sheetTitle={isDaily ? 'Pick the day' : 'Pick the first day'} maxIso={today} yearPicker value={from}
                  onChange={(iso) => { setFrom(iso); if (isDaily || iso > to) setTo(iso) }} />
              </div>
              {!isDaily && (
                <div className="rd-date">
                  <span className="a-label" id="rd-to-l">To</span>
                  <DatePicker id="rd-to" ariaLabel="To" sheetTitle="Pick the last day" minIso={from} maxIso={today} yearPicker value={to} onChange={setTo} />
                </div>
              )}
            </div>
          )}
          {rangeError && <p className="a-field-error" role="alert"><Icons.error size={16} aria-hidden="true" /> {rangeError}</p>}
        </fieldset>

        {(canScope || needsAgent) && (
          <fieldset className="rd-step">
            <legend className="rd-legend">Agents</legend>
            {canScope && (
              <div className="ch-chips">
                <button type="button" className={`chip${!oneAgent ? ' is-on' : ''}`} aria-pressed={!oneAgent} onClick={() => setOneAgent(false)}>All agents</button>
                <button type="button" className={`chip${oneAgent ? ' is-on' : ''}`} aria-pressed={oneAgent} onClick={() => setOneAgent(true)}>One agent</button>
              </div>
            )}
            {scoped && (
              agentsFailed ? <InlineError text="The agent list didn’t load." onRetry={loadAgents} />
              : agents === null ? <div className="skel rd-skel" aria-busy="true" />
              : (
                <div className="rd-agent">
                  <input className="a-input" type="search" placeholder="Search name or agent ID" aria-label="Search agents" value={filter} onChange={(e) => setFilter(e.target.value)} />
                  <select className="a-input" aria-label="Agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                    <option value="">{shown.length ? 'Choose an agent' : 'No agent matches'}</option>
                    {shown.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.code}</option>)}
                  </select>
                </div>
              )
            )}
          </fieldset>
        )}

        <div className="rd-foot">
          <p className="rd-covers"><Icons.calendar size={16} aria-hidden="true" /> {covers}</p>
          <div className="rd-actions">
            <button type="button" className="btn btn-green" disabled={busy !== null} aria-busy={busy === 'pdf'} onClick={() => download('pdf')}>
              <Icons.download size={20} aria-hidden="true" /> {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}
            </button>
            <button type="button" className="btn btn-outline" disabled={busy !== null} aria-busy={busy === 'xlsx'} onClick={() => download('xlsx')}>
              {busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}
            </button>
          </div>
        </div>
      </section>
      </div>

      {toastNode}
    </>
  )
}
