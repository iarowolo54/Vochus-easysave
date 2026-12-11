'use client'

import { useMemo, useState } from 'react'
import DatePicker from '@/components/ui/DatePicker'
import { isNight } from '@/lib/bulk-message-rules'
import { DialogNote, Field, Ledger, LedgerRow, Modal, Segmented, nairaKobo } from '../../_components/admin-ui'
import { NO_CONNECTION, errorOf, requestBody, type Draft, type Preview } from './types'

const SKIP_TEXT = { 'no phone': 'no phone number', 'number outside Nigeria': 'number from abroad, which can’t get texts, and no email', 'no confirmed email': 'no confirmed email', 'duplicate number': 'shares a number with someone above', 'duplicate email': 'shares an email with someone above' } as const

/** Lagos is UTC+1 all year. */
const lagosParts = (d: Date) => { const l = new Date(d.getTime() + 3_600_000).toISOString(); return { day: l.slice(0, 10), time: l.slice(11, 16) } }
const fromLagos = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`)
const whenText = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`

export default function ConfirmSend({ draft, preview, editing, onBack, onClose, onDone }: {
  draft: Draft
  preview: Preview
  editing: { id: string; scheduledAt: string } | null
  onBack: () => void
  onClose: () => void
  onDone: (msg: string) => void
}) {
  const [idemKey] = useState(() => crypto.randomUUID())
  // A fresh schedule starts an hour ahead, on the next quarter hour.
  const start = editing ? new Date(editing.scheduledAt) : new Date(Math.ceil((Date.now() + 60 * 60_000) / 900_000) * 900_000)
  const [when, setWhen] = useState<'now' | 'later'>(editing ? 'later' : 'now')
  const [day, setDay] = useState(lagosParts(start).day)
  const [time, setTime] = useState(lagosParts(start).time)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [showSkipped, setShowSkipped] = useState(false)
  const [showEmail, setShowEmail] = useState(false)

  const today = lagosParts(new Date()).day
  const lastDay = lagosParts(new Date(Date.now() + 30 * 86_400_000)).day
  const at = when === 'later' && /^\d{2}:\d{2}$/.test(time) ? fromLagos(day, time) : null
  const night = useMemo(() => isNight(at ?? new Date()), [at])
  const e = preview.estimate
  const noPrice = preview.pricePerPage <= 0

  async function submit() {
    if (when === 'later' && !at) { setErr('Choose a time.'); return }
    setBusy(true); setErr('')
    try {
      const body = requestBody(draft, { idemKey, scheduledAt: at ? at.toISOString() : null })
      const res = await fetch(editing ? `/api/admin/bulk-messages/${editing.id}` : '/api/admin/bulk-messages', {
        method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!res.ok) {
        const x = await errorOf(res, 'It wasn’t sent. Try again.')
        setErr(x.errors?.scheduledAt ?? x.message)
        return
      }
      onDone(editing ? 'Changes saved' : at ? `Scheduled for ${whenText(at)}` : 'Sending now')
    } catch {
      setErr(NO_CONNECTION)
    } finally {
      setBusy(false)
    }
  }

  const label = busy ? (editing ? 'Saving…' : 'Sending…')
    : editing ? 'Save changes'
    : at ? `Schedule for ${whenText(at)}`
    : `Send to ${plural(e.people, 'person', 'people')}`

  return (
    <Modal size="lg" icon="send" title={editing ? 'Check the changes' : 'Check and send'} onClose={onClose} onBack={onBack} busy={busy} error={err || undefined}
      sub={when === 'later' ? 'Who gets it is worked out again when it goes, so these numbers are today’s estimate.' : undefined}
      footer={<>
        <button type="button" className="btn btn-outline" onClick={onBack} disabled={busy}>Back</button>
        <button type="button" className="btn btn-green" onClick={submit} disabled={busy || preview.balanceShort || (noPrice && e.sms > 0)}>{label}</button>
      </>}>
      <Ledger>
        {e.sms > 0 && <LedgerRow label={`Texts · ${plural(e.sms, 'person', 'people')}`}>{plural(e.smsPages, 'page')}</LedgerRow>}
        {e.email > 0 && <LedgerRow label={`Emails · ${plural(e.email, 'person', 'people')}`}>Free</LedgerRow>}
        {e.sms > 0 && (
          <LedgerRow label="Estimated cost" total strong>
            {noPrice ? <span className="am-warn">Set the SMS price first</span> : nairaKobo(e.cost)}
          </LedgerRow>
        )}
        {preview.balance !== null && <LedgerRow label="KudiSMS balance">{nairaKobo(preview.balance)}</LedgerRow>}
      </Ledger>

      {noPrice && e.sms > 0 && <DialogNote warn>The SMS price per page isn’t set, so the cost can’t be worked out. Close this and use <strong>SMS price</strong> at the top of the page.</DialogNote>}
      {preview.balanceShort && <DialogNote warn>Your KudiSMS balance can’t cover this. Top up KudiSMS, then try again.</DialogNote>}
      {preview.sms && preview.sms.morePagesFor > 0 && (
        <DialogNote>{plural(preview.sms.morePagesFor, 'person', 'people')} {preview.sms.morePagesFor === 1 ? 'gets' : 'get'} an extra page because a long name or code makes their text longer. That is counted above.</DialogNote>
      )}
      {preview.emailOverLimit && <DialogNote warn>This is more than your mail server’s daily limit of {preview.emailDailyLimit.toLocaleString('en-NG')} emails. Some may be delayed or land in spam.</DialogNote>}

      {preview.skipped.length > 0 && (
        <div className="bm-skipped">
          <button type="button" className="bm-expand" aria-expanded={showSkipped} onClick={() => setShowSkipped(s => !s)}>
            {plural(preview.skipped.length, 'person', 'people')} won’t get it · {showSkipped ? 'Hide' : 'See who'}
          </button>
          {showSkipped && (
            <ul className="bm-skip-list">
              {preview.skipped.map((s, i) => <li key={i}><span className="am-strong">{s.name}</span> <span className="am-muted">{s.displayId} · {SKIP_TEXT[s.reason]}</span></li>)}
            </ul>
          )}
        </div>
      )}

      {preview.sample.sms && (
        <div className="bm-sample">
          <p className="a-label">What {preview.sample.name ?? 'they'} will get</p>
          <div className="bm-bubble">{preview.sample.sms}</div>
        </div>
      )}
      {preview.sample.emailHtml && (
        <div className="bm-sample">
          <button type="button" className="bm-expand" aria-expanded={showEmail} onClick={() => setShowEmail(s => !s)}>{showEmail ? 'Hide the email' : 'See the email'}</button>
          {showEmail && <iframe className="bm-email-frame" title="Email preview" sandbox="" srcDoc={preview.sample.emailHtml} />}
        </div>
      )}

      <div className="bm-when">
        {!editing && (
          <Segmented label="When" value={when} onChange={setWhen} options={[{ value: 'now', label: 'Send now' }, { value: 'later', label: 'Schedule' }]} />
        )}
        {when === 'later' && (
          <div className="am-2col">
            <Field id="bm-day" label="Date">
              <DatePicker id="bm-day" value={day} onChange={setDay} minIso={today} maxIso={lastDay} sheetTitle="Send on" ariaLabel="Send on" />
            </Field>
            <Field id="bm-time" label="Time (Lagos)">
              <input id="bm-time" className="a-input" type="time" step={300} value={time} onChange={ev => setTime(ev.target.value)} />
            </Field>
          </div>
        )}
        {night && <DialogNote warn>That’s between 9 pm and 7 am. People may be asleep; fine for something urgent.</DialogNote>}
      </div>
    </Modal>
  )
}
