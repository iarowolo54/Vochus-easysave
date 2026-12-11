'use client'

import { useCallback, useEffect, useState } from 'react'
import { Icons } from '@/components/ui/icons'
import { ConfirmModal, Empty, Field, LoadError, Modal, PageHeader, RowMenu, TableSkeleton, dateTime, nairaKobo, useToast } from '../_components/admin-ui'
import Composer from './_components/Composer'
import ConfirmSend from './_components/ConfirmSend'
import SendDetail from './_components/SendDetail'
import { EMPTY_DRAFT, NO_CONNECTION, STATUS, errorOf, requestBody, type BulkFilters, type Draft, type Options, type Picked, type Preview, type SendRow } from './_components/types'

type Step = { kind: 'write' } | { kind: 'confirm'; preview: Preview }
type Editing = { id: string; scheduledAt: string } | null
type Settings = { smsPricePerPage: number; emailDailyLimit: number }

function progress(s: SendRow): string {
  if (s.status === 'Scheduled') return new Date(s.scheduledAt).getTime() <= Date.now() ? 'Starting…' : `About ${s.estPeople.toLocaleString('en-NG')} people`
  if (s.status === 'Cancelled' || s.status === 'NotSent') return '—'
  const parts = [`${s.sentCount.toLocaleString('en-NG')} sent`]
  if (s.failedCount) parts.push(`${s.failedCount} failed`)
  if (s.waiting) parts.push(`${s.waiting} to go`)
  return parts.join(' · ')
}

export default function BulkMessagesPage() {
  const [sends, setSends] = useState<SendRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [options, setOptions] = useState<Options | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [toastNode, toast] = useToast()

  const [step, setStep] = useState<Step | null>(null)
  const [draft, setDraftState] = useState<Draft>(EMPTY_DRAFT)
  const [editing, setEditing] = useState<Editing>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [checking, setChecking] = useState(false)
  const [formErr, setFormErr] = useState('')

  const [viewing, setViewing] = useState<string | null>(null)
  const [action, setAction] = useState<{ kind: 'cancel' | 'retry'; send: SendRow } | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionErr, setActionErr] = useState('')

  const [priceOpen, setPriceOpen] = useState(false)
  const [priceForm, setPriceForm] = useState({ price: '', limit: '' })
  const [priceBusy, setPriceBusy] = useState(false)
  const [priceErr, setPriceErr] = useState('')

  const setDraft = useCallback((fn: (d: Draft) => Draft) => { setDraftState(fn); setErrors({}); setFormErr('') }, [])

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/admin/bulk-messages', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setSends(((await res.json()) as { sends: SendRow[] }).sends)
      setLoaded(true)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    fetch('/api/admin/bulk-messages/options', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(setOptions).catch(() => {})
    fetch('/api/admin/bulk-messages/settings', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(setSettings).catch(() => {})
  }, [])
  // Keep the list fresh while something is sending.
  const busySending = sends.some(s => s.status === 'Sending' || (s.status === 'Scheduled' && new Date(s.scheduledAt).getTime() <= Date.now() + 60_000))
  useEffect(() => {
    if (!busySending) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [busySending, load])

  function openNew() { setEditing(null); setDraftState(EMPTY_DRAFT); setErrors({}); setFormErr(''); setStep({ kind: 'write' }) }

  async function openEdit(s: SendRow) {
    try {
      const res = await fetch(`/api/admin/bulk-messages/${s.id}?page=1`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const d = await res.json() as { send: SendRow & { filters: BulkFilters; picked: Picked[]; emailBody: string | null } }
      const f = d.send.filters
      setDraftState({
        groups: f.groups, agentIds: f.agentIds, states: f.states, lgas: f.lgas, status: f.status, where: f.where ?? 'all',
        noSavingDays: f.noSavingDays ? String(f.noSavingDays) : '', picked: d.send.picked, channelMode: d.send.channelMode,
        smsText: d.send.smsText ?? '', emailSubject: d.send.emailSubject ?? '', emailBody: d.send.emailBody ?? '',
      })
      setEditing({ id: s.id, scheduledAt: s.scheduledAt }); setErrors({}); setFormErr(''); setStep({ kind: 'write' })
    } catch {
      toast('That message didn’t open. Try again.', 'error')
    }
  }

  async function check() {
    setChecking(true); setFormErr('')
    try {
      const res = await fetch('/api/admin/bulk-messages/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody(draft, { idemKey: 'preview-only', scheduledAt: null })),
      })
      if (!res.ok) {
        const e = await errorOf(res, 'That didn’t work. Try again.')
        const { idemKey: _i, scheduledAt: _s, ...fieldErrors } = e.errors ?? {}
        void _i; void _s
        setErrors(fieldErrors); setFormErr(Object.keys(fieldErrors).length ? e.message : e.message)
        return
      }
      const preview = await res.json() as Preview
      if (preview.estimate.people === 0) { setFormErr('Nobody in this group can be reached this way. Change who it goes to or how it is sent.'); return }
      setStep({ kind: 'confirm', preview })
    } catch {
      setFormErr(NO_CONNECTION)
    } finally {
      setChecking(false)
    }
  }

  async function runAction() {
    if (!action) return
    setActionBusy(true); setActionErr('')
    try {
      const res = await fetch(`/api/admin/bulk-messages/${action.send.id}/${action.kind}`, { method: 'POST' })
      if (!res.ok) { setActionErr((await errorOf(res, 'That didn’t go through. Try again.')).message); return }
      toast(action.kind === 'cancel' ? 'Cancelled' : 'Sending again', 'success')
      setAction(null); setViewing(null)
      load()
    } catch {
      setActionErr(NO_CONNECTION)
    } finally {
      setActionBusy(false)
    }
  }

  function openPrice() {
    setPriceForm({ price: settings ? String(settings.smsPricePerPage || '') : '', limit: settings ? String(settings.emailDailyLimit) : '300' })
    setPriceErr(''); setPriceOpen(true)
  }
  async function savePrice() {
    setPriceBusy(true); setPriceErr('')
    try {
      const res = await fetch('/api/admin/bulk-messages/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ smsPricePerPage: priceForm.price, emailDailyLimit: priceForm.limit }),
      })
      if (!res.ok) { setPriceErr((await errorOf(res, 'It wasn’t saved. Try again.')).message); return }
      setSettings(await res.json() as Settings)
      setPriceOpen(false); toast('Saved', 'success')
    } catch {
      setPriceErr(NO_CONNECTION)
    } finally {
      setPriceBusy(false)
    }
  }

  const attention = sends.filter(s => s.status === 'NotSent' || s.status === 'Stopped')
  const newButton = <button type="button" className="btn btn-green" onClick={openNew}><Icons.send size={18} aria-hidden="true" /> New message</button>
  const priceButton = (
    <button type="button" className="btn btn-outline" onClick={openPrice}>
      {settings && settings.smsPricePerPage > 0 ? `SMS price ${nairaKobo(settings.smsPricePerPage)}/page` : 'Set SMS price'}
    </button>
  )

  return (
    <>
      <PageHeader title="Send SMS or email" sub="Text or email a group of customers or agents, now or at a set time." actions={<div className="bm-head-actions">{priceButton}{newButton}</div>} />

      {attention.map(s => (
        <div key={s.id} className="a-alert a-alert-r bm-attention" role="alert">
          <span><strong>{STATUS[s.status].label}:</strong> {s.summary}. {s.notSentReason}</span>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setViewing(s.id)}>Open</button>
        </div>
      ))}

      {failed && !loaded ? (
        <section className="card"><LoadError what="messages" onRetry={load} /></section>
      ) : (
        <section className="card" aria-labelledby="bm-h">
          <div className="card-hd"><h3 id="bm-h">Messages</h3></div>
          {!loaded ? <TableSkeleton rows={3} cols={5} />
            : sends.length === 0 ? <Empty icon="send" title="No messages sent yet" text="Send a text or email to cash customers, online customers or agents, or schedule one for later." action={newButton} />
            : (
              <div className="tbl-wrap tbl-stack">
                <table>
                  <thead><tr><th>Message</th><th>Who</th><th>When</th><th>Progress</th><th className="num">Cost (est.)</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
                  <tbody>
                    {sends.map(s => (
                      <tr key={s.id}>
                        <td className="td-name"><div className="am-msg-preview">{s.smsText ?? s.emailSubject}</div></td>
                        <td data-label="Who">{s.summary}</td>
                        <td data-label="When" className="am-nowrap">{dateTime(s.startedAt ?? s.scheduledAt)}</td>
                        <td data-label="Progress">{progress(s)}</td>
                        <td data-label="Cost (est.)" className="num">{s.estSmsPages && s.status !== 'NotSent' && s.status !== 'Cancelled' ? nairaKobo(s.status === 'Scheduled' ? s.estCost : (s.estCost / s.estSmsPages) * s.smsPagesSent) : '—'}</td>
                        <td data-label="Status"><span className={`bdg ${STATUS[s.status].cls}`}>{STATUS[s.status].label}</span></td>
                        <td>
                          <div className="a-row-actions">
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => setViewing(s.id)}>View</button>
                            {s.status === 'Scheduled' && new Date(s.scheduledAt).getTime() > Date.now() + 60_000 && (
                              <RowMenu label="More actions" items={[
                                { label: 'Edit', onSelect: () => openEdit(s) },
                                { label: 'Cancel it', danger: true, onSelect: () => { setActionErr(''); setAction({ kind: 'cancel', send: s }) } },
                              ]} />
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      )}

      {step?.kind === 'write' && (
        <Modal size="lg" icon="send" title={editing ? 'Edit scheduled message' : 'New message'} onClose={() => setStep(null)} busy={checking} error={formErr || undefined}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setStep(null)} disabled={checking}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Check and send'}</button>
          </>}>
          <Composer draft={draft} setDraft={setDraft} options={options} errors={errors} />
        </Modal>
      )}
      {step?.kind === 'confirm' && (
        <ConfirmSend draft={draft} preview={step.preview} editing={editing}
          onBack={() => setStep({ kind: 'write' })} onClose={() => setStep(null)}
          onDone={msg => { setStep(null); toast(msg, 'success'); load() }} />
      )}

      {viewing && (
        <SendDetail id={viewing} onClose={() => setViewing(null)}
          onRetry={() => { const s = sends.find(x => x.id === viewing); if (s) { setActionErr(''); setAction({ kind: 'retry', send: s }) } }} />
      )}

      {action?.kind === 'cancel' && (
        <ConfirmModal title="Cancel this message?" body={<>It won’t be sent. {action.send.summary}.</>} confirmLabel="Cancel it" danger
          busy={actionBusy} error={actionErr} onConfirm={runAction} onClose={() => setAction(null)} />
      )}
      {action?.kind === 'retry' && (
        <ConfirmModal icon="send" title="Send to the ones that failed?" confirmLabel="Retry"
          body={<>Texts cost money again. If texts failed because KudiSMS ran out of credit, top up first.{action.send.failedCount ? <> {action.send.failedCount} failed.</> : null}</>}
          busy={actionBusy} error={actionErr} onConfirm={runAction} onClose={() => setAction(null)} />
      )}

      {priceOpen && (
        <Modal icon="settings" title="SMS price and email limit" onClose={() => setPriceOpen(false)} busy={priceBusy} error={priceErr || undefined}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setPriceOpen(false)} disabled={priceBusy}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={savePrice} disabled={priceBusy}>{priceBusy ? 'Saving…' : 'Save'}</button>
          </>}>
          <form onSubmit={e => { e.preventDefault(); savePrice() }} noValidate>
            <Field id="bm-price" label="KudiSMS price per page (₦)" hint="Check it on your KudiSMS dashboard. Used to show the cost before sending.">
              <input id="bm-price" className="a-input" inputMode="decimal" value={priceForm.price} placeholder="e.g. 2.80"
                onChange={e => setPriceForm(f => ({ ...f, price: e.target.value.replace(/[^\d.]/g, '') }))} />
            </Field>
            <Field id="bm-limit" label="Emails your mail server allows per day" hint="Sends bigger than this get a warning.">
              <input id="bm-limit" className="a-input" inputMode="numeric" value={priceForm.limit}
                onChange={e => setPriceForm(f => ({ ...f, limit: e.target.value.replace(/\D/g, '') }))} />
            </Field>
          </form>
        </Modal>
      )}
      {toastNode}
    </>
  )
}
