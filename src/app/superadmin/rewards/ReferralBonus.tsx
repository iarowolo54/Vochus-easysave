'use client'

// Rewards → Referral bonus: on/off and the two amounts (by the referring customer's type), plus bonuses paid.
import { useCallback, useEffect, useState } from 'react'
import { blockMinus } from '@/lib/numeric'
import { Empty, Field, LoadError, Modal, TableSkeleton, naira, shortDate, useToast } from '../_components/admin-ui'

interface Settings { on: boolean; onlineAmount: number; cashAmount: number; minSaving: number }
interface Person { firstName: string; lastName: string; customerId: string }
interface Bonus { id: string; amount: number; referrerType: string; createdAt: string; referrer: Person; referred: Person }
interface Data { settings: Settings; totalAmount: number; totalCount: number; recent: Bonus[] }
type Form = { on: boolean; onlineAmount: string; cashAmount: string; minSaving: string }

const digits = (s: string) => s.replace(/[^\d]/g, '')
const who = (p: Person) => `${p.firstName} ${p.lastName}`

export default function ReferralBonus() {
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [form, setForm] = useState<Form | null>(null)
  const [formErr, setFormErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [toastNode, toast] = useToast()

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/admin/referral-settings', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json() as Data)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { load() }, [load])

  const s = data?.settings
  const openEdit = () => {
    if (!s) return
    setFormErr('')
    setForm({ on: s.on, onlineAmount: String(s.onlineAmount), cashAmount: String(s.cashAmount), minSaving: String(s.minSaving) })
  }
  const formBad = form ? (form.onlineAmount === '' || form.cashAmount === '' ? 'Enter both amounts. Use 0 for no bonus.'
    : form.minSaving === '' ? 'Enter the smallest total saving. Use 0 for no minimum.'
    : form.on && Number(form.onlineAmount) === 0 && Number(form.cashAmount) === 0 ? 'Set at least one bonus amount before turning it on.' : '') : ''

  const save = async () => {
    if (!form || formBad) return
    setSaving(true); setFormErr('')
    try {
      const res = await fetch('/api/admin/referral-settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: form.on, onlineAmount: Number(form.onlineAmount), cashAmount: Number(form.cashAmount), minSaving: Number(form.minSaving) }),
      })
      const d = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) { setFormErr(d.error ?? 'We couldn’t save the referral bonus. Try again.'); return }
      setForm(null)
      toast('Referral bonus saved.', 'success')
      load()
    } catch { setFormErr('We couldn’t reach the server. Check the connection and try again.') }
    finally { setSaving(false) }
  }

  if (failed && !data) return <section className="card"><LoadError what="the referral bonus" onRetry={load} /></section>

  return (
    <>
      <section className="card am-section" aria-labelledby="rb-set-h">
        <div className="card-hd">
          <div>
            <h3 id="rb-set-h">Settings</h3>
            <p className="am-card-sub">Paid to the customer who referred, once the new customer’s savings reach the smallest total saving. The amount depends on the referring customer’s type.</p>
          </div>
          <button type="button" className="btn btn-sm btn-outline" onClick={openEdit} disabled={!s}>Edit</button>
        </div>
        {!s ? <TableSkeleton rows={2} cols={3} /> : (
          <dl className="ma-facts">
            <div><dt>Status</dt><dd><span className={`bdg ${s.on ? 'bdg-g' : 'bdg-grey'}`}>{s.on ? 'On' : 'Off'}</span></dd></div>
            <div><dt>Online customer refers</dt><dd>{naira(s.onlineAmount)}</dd></div>
            <div><dt>Cash customer refers</dt><dd>{naira(s.cashAmount)}</dd></div>
            <div><dt>Smallest total saving</dt><dd>{s.minSaving > 0 ? naira(s.minSaving) : 'No minimum'}</dd></div>
            <div><dt>Paid so far</dt><dd>{naira(data.totalAmount)} · {data.totalCount.toLocaleString('en-NG')} {data.totalCount === 1 ? 'bonus' : 'bonuses'}</dd></div>
          </dl>
        )}
      </section>

      <section className="card" aria-labelledby="rb-paid-h">
        <div className="card-hd"><div><h3 id="rb-paid-h">Bonuses paid</h3><p className="am-card-sub">The latest 100.</p></div></div>
        {!data ? <TableSkeleton rows={3} cols={4} />
          : data.recent.length === 0 ? <Empty icon="gift" title="No referral bonuses yet" text="They appear here once a referred customer’s savings reach the smallest total saving." />
          : (
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Paid to</th><th>For referring</th><th className="num">Amount</th><th>Date</th></tr></thead>
                <tbody>
                  {data.recent.map(b => (
                    <tr key={b.id}>
                      <td data-label="Paid to">{who(b.referrer)}<span className="ui-block am-muted">{b.referrer.customerId} · {b.referrerType === 'online' ? 'Online' : 'Cash'}</span></td>
                      <td data-label="For referring">{who(b.referred)}<span className="ui-block am-muted">{b.referred.customerId}</span></td>
                      <td className="num am-strong" data-label="Amount">{naira(b.amount)}</td>
                      <td className="am-muted am-nowrap" data-label="Date">{shortDate(b.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
      {failed && data && <p className="a-alert a-alert-a am-refresh-err" role="status">We couldn’t refresh the referral bonus. <button type="button" className="card-link" onClick={load}>Try again</button></p>}

      {form && (
        <Modal icon="gift" title="Referral bonus" sub="Changes apply to bonuses paid from now. Bonuses already paid don’t change." error={formErr || undefined}
          onClose={() => setForm(null)} busy={saving}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={save} disabled={saving || !!formBad}>{saving ? 'Saving…' : 'Save'}</button>
          </>}>
          <form onSubmit={e => { e.preventDefault(); if (!formBad) save() }} noValidate>
            <label className="cs-check ma-on">
              <input type="checkbox" checked={form.on} onChange={e => setForm({ ...form, on: e.target.checked })} />
              <span>Pay customers a bonus for referring</span>
            </label>
            <Field id="rb-online" label="Online customer refers" hint="Whole naira. Use 0 for no bonus.">
              <input id="rb-online" className="a-input" inputMode="numeric" value={form.onlineAmount} onKeyDown={blockMinus}
                onChange={e => setForm({ ...form, onlineAmount: digits(e.target.value).slice(0, 6) })} />
            </Field>
            <Field id="rb-cash" label="Cash customer refers" hint="Whole naira. Use 0 for no bonus.">
              <input id="rb-cash" className="a-input" inputMode="numeric" value={form.cashAmount} onKeyDown={blockMinus}
                onChange={e => setForm({ ...form, cashAmount: digits(e.target.value).slice(0, 6) })} />
            </Field>
            <Field id="rb-min" label="Smallest total saving" hint="The new customer must save at least this much in total before the bonus is paid. Use 0 for no minimum.">
              <input id="rb-min" className="a-input" inputMode="numeric" value={form.minSaving} onKeyDown={blockMinus}
                onChange={e => setForm({ ...form, minSaving: digits(e.target.value).slice(0, 6) })} />
            </Field>
            {formBad && <p className="a-hint" role="status">{formBad}</p>}
            <p className="ma-form-sub">Keep each amount below the registration fee, so registering made-up customers never pays.</p>
          </form>
        </Modal>
      )}
      {toastNode}
    </>
  )
}
