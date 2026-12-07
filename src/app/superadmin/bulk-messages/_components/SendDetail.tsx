'use client'

import { useCallback, useEffect, useState } from 'react'
import { InlineError, Ledger, LedgerRow, Modal, Pager, Segmented, TableSkeleton, dateTime, nairaKobo } from '../../_components/admin-ui'
import { MODE_LABEL, STATUS, type SendRow } from './types'

type Recipient = { id: string; kind: string; displayId: string; name: string; channel: 'sms' | 'email'; to: string; pages: number; status: string; error: string | null; sentAt: string | null }
type Detail = {
  send: SendRow & { emailBody: string | null }
  counts: Record<string, number>
  recipients: Recipient[]
  total: number
  page: number
}
type Filter = 'all' | 'Failed' | 'Waiting'

const ROW_STATUS: Record<string, { label: string; cls: string }> = {
  Waiting: { label: 'Waiting', cls: 'bdg-grey' }, Sending: { label: 'Sending', cls: 'bdg-a' }, Sent: { label: 'Sent', cls: 'bdg-g' }, Failed: { label: 'Failed', cls: 'bdg-r' },
  Unknown: { label: 'Not sure', cls: 'bdg-a' },
}

export default function SendDetail({ id, onClose, onRetry }: { id: string; onClose: () => void; onRetry: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [failed, setFailed] = useState(false)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<Filter>('all')

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const qs = new URLSearchParams({ page: String(page), ...(filter !== 'all' ? { status: filter } : {}) })
      const res = await fetch(`/api/admin/bulk-messages/${id}?${qs}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setD(await res.json() as Detail)
    } catch {
      setFailed(true)
    }
  }, [id, page, filter])
  useEffect(() => { load() }, [load])
  // Live progress while it sends.
  useEffect(() => {
    if (d?.send.status !== 'Sending') return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [d?.send.status, load])

  const s = d?.send
  const st = s ? STATUS[s.status] : null
  const c = d?.counts ?? {}
  const waiting = (c.Waiting ?? 0) + (c.Sending ?? 0)
  const canRetry = !!s && (s.status === 'Stopped' || (s.status === 'Done' && (c.Failed ?? 0) > 0))

  return (
    <Modal size="lg" icon="send" title={s ? s.summary : 'Message'} onClose={onClose}
      sub={st ? <span className={`bdg ${st.cls}`}>{st.label}</span> : undefined}
      footer={<>
        {canRetry && <button type="button" className="btn btn-green" onClick={onRetry}>Retry {c.Failed ? `${c.Failed} failed` : ''}</button>}
        <button type="button" className="btn btn-outline" onClick={onClose}>Close</button>
      </>}>
      {failed && !d ? <InlineError text="This message didn’t load." onRetry={load} />
        : !s ? <TableSkeleton rows={4} cols={3} />
        : <>
          {s.notSentReason && <div className="a-alert a-alert-r" role="alert">{s.notSentReason}</div>}
          <Ledger>
            <LedgerRow label={s.status === 'Scheduled' ? 'Goes out' : 'Sent'}>{dateTime(s.startedAt ?? s.scheduledAt)}</LedgerRow>
            <LedgerRow label="How">{MODE_LABEL[s.channelMode]}</LedgerRow>
            {s.status === 'Scheduled'
              ? <LedgerRow label="Estimate today">{s.estPeople.toLocaleString('en-NG')} people · {nairaKobo(s.estCost)}</LedgerRow>
              : <>
                <LedgerRow label="Delivered">{(c.Sent ?? 0).toLocaleString('en-NG')}</LedgerRow>
                {(c.Failed ?? 0) > 0 && <LedgerRow label="Failed"><span className="am-neg">{c.Failed}</span></LedgerRow>}
                {(c.Unknown ?? 0) > 0 && <LedgerRow label="Not sure">{c.Unknown}</LedgerRow>}
                {waiting > 0 && <LedgerRow label="Still to go">{waiting}</LedgerRow>}
                <LedgerRow label="SMS pages used">{s.smsPagesSent.toLocaleString('en-NG')}</LedgerRow>
                <LedgerRow label="Estimated cost" strong>{nairaKobo(s.estSmsPages ? (s.estCost / s.estSmsPages) * s.smsPagesSent : 0)}</LedgerRow>
              </>}
            <LedgerRow label="By">{s.createdByName}</LedgerRow>
          </Ledger>
          {(c.Unknown ?? 0) > 0 && <p className="a-hint">“Not sure” means KudiSMS didn’t answer in time, so the text may have arrived. Retry leaves these out so nobody pays twice.</p>}
          {s.smsText && <div className="bm-sample"><p className="a-label">Text message</p><div className="bm-bubble">{s.smsText}</div></div>}
          {s.emailSubject && <div className="bm-sample"><p className="a-label">Email · {s.emailSubject}</p><div className="bm-bubble bm-bubble-mail">{s.emailBody}</div></div>}

          {s.status !== 'Scheduled' && s.status !== 'Cancelled' && (
            <section aria-label="Who it went to" className="bm-recips">
              <Segmented label="Show" value={filter} onChange={v => { setFilter(v); setPage(1) }}
                options={[{ value: 'all', label: 'Everyone' }, { value: 'Failed', label: 'Failed', count: c.Failed ?? 0 }, { value: 'Waiting', label: 'Waiting', count: c.Waiting ?? 0 }]} />
              {d.recipients.length === 0 ? <p className="am-inline-empty">No one here.</p> : (
                <div className="tbl-wrap tbl-stack">
                  <table>
                    <thead><tr><th>Person</th><th>To</th><th>Status</th></tr></thead>
                    <tbody>
                      {d.recipients.map(r => (
                        <tr key={r.id}>
                          <td className="td-name">{r.name}<div className="am-muted">{r.displayId}</div></td>
                          <td data-label="To" className="am-mono">{r.channel === 'sms' ? `Text · ${r.to}` : `Email · ${r.to}`}</td>
                          <td data-label="Status">
                            <span className={`bdg ${ROW_STATUS[r.status]?.cls ?? 'bdg-grey'}`}>{ROW_STATUS[r.status]?.label ?? r.status}</span>
                            {r.error && <div className="am-muted bm-err">{r.error}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pager page={page} pageSize={50} total={d.total} onPage={setPage} />
            </section>
          )}
        </>}
    </Modal>
  )
}
