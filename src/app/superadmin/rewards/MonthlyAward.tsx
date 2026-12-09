'use client'

// Rewards → Monthly bonus: the agent monthly award settings, this month's progress, Agents of the Month and bonuses paid.
import { useCallback, useEffect, useState } from 'react'
import { blockMinus } from '@/lib/numeric'
import { Empty, Field, LoadError, Modal, TableSkeleton, naira, shortDate, useToast } from '../_components/admin-ui'

interface Tier { customers: number; amount: number }
interface Settings {
  tiers: Tier[]; enabled: boolean; winnerMin: number; enabledFrom: string | null
  signatoryName: string; signatureImage: string | null; contactEmail: string; contactPhone: string
}
interface Row { agentId: string; agentCode: string; name: string; counted: number; bonusPaid: number }
interface Award { id: string; period: string; tier: number; amount: number; customersCounted: number; createdAt: string; agent: { name: string; agentId: string } }
interface Winner {
  period: string; customersCounted: number; emailedAt: string | null; emailNote: string | null; hasPictures: boolean
  agent: { name: string; agentId: string; location: string }
}
interface Data { settings: Settings; period: string; leaderboard: Row[]; awards: Award[]; winners: Winner[] }

type FormTier = { customers: string; amount: string }
type Form = { tiers: FormTier[]; winnerMin: string; enabled: boolean; signatoryName: string; signatureImage: string | null; contactEmail: string; contactPhone: string }

const monthName = (p: string) => {
  const [y, m] = p.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
const digits = (s: string) => s.replace(/[^\d]/g, '')
/** 10000 → "10,000" while typing; the form keeps plain digits. */
const withCommas = (d: string) => (d ? Number(d).toLocaleString('en-NG') : '')
const MAX_SIGNATURE_BYTES = 300 * 1024
const MAX_TIERS = 10

/** Why the levels can't be saved yet, or '' when they're fine. The server checks the same rules. */
function tiersProblem(tiers: FormTier[]): string {
  for (const [i, t] of tiers.entries()) {
    const c = Number(t.customers), a = Number(t.amount)
    if (t.customers === '' || t.amount === '') return 'Fill in every level, or remove the empty one.'
    if (!(c >= 1 && c <= 1000)) return `Level ${i + 1}: new savers must be from 1 to 1,000.`
    if (!(a > 0 && a <= 1_000_000)) return `Level ${i + 1}: the bonus must be more than ₦0 and at most ₦1,000,000.`
    if (i > 0 && c <= Number(tiers[i - 1].customers)) return `Level ${i + 1} must need more new savers than level ${i}.`
    if (i > 0 && a <= Number(tiers[i - 1].amount)) return `Level ${i + 1} must pay more than level ${i}.`
  }
  return ''
}

async function errorOf(res: Response, fallback: string) {
  const d = await res.json().catch(() => ({})) as { error?: string }
  return d.error ?? fallback
}

export default function MonthlyAward() {
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [toastNode, toast] = useToast()
  const [form, setForm] = useState<Form | null>(null)
  const [formErr, setFormErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [stamp, setStamp] = useState(0)

  const load = useCallback(async () => {
    setLoading(true); setFailed(false)
    try {
      const res = await fetch('/api/admin/rewards/monthly')
      if (!res.ok) throw new Error()
      setData(await res.json() as Data)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { load() }, [load])

  function openEdit() {
    if (!data) return
    const s = data.settings
    setForm({
      tiers: s.tiers.map(t => ({ customers: String(t.customers), amount: String(t.amount) })), winnerMin: String(s.winnerMin), enabled: s.enabled,
      signatoryName: s.signatoryName, signatureImage: s.signatureImage, contactEmail: s.contactEmail, contactPhone: s.contactPhone,
    })
    setFormErr('')
  }

  function pickSignature(file: File | undefined) {
    if (!file || !form) return
    if (!/^image\/(png|jpeg)$/.test(file.type)) { setFormErr('Choose a PNG or JPG picture of the signature.'); return }
    if (file.size > MAX_SIGNATURE_BYTES) { setFormErr('The signature picture is too big. Use one under 300 KB.'); return }
    const reader = new FileReader()
    reader.onload = () => { if (typeof reader.result === 'string') setForm(f => f && { ...f, signatureImage: reader.result as string }) }
    reader.readAsDataURL(file)
  }

  async function save() {
    if (!form) return
    setSaving(true); setFormErr('')
    try {
      const res = await fetch('/api/admin/rewards/monthly', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tiers: form.tiers.map(t => ({ customers: Number(t.customers), amount: Number(t.amount) })), winnerMin: Number(form.winnerMin),
          enabled: form.enabled, signatoryName: form.signatoryName, signatureImage: form.signatureImage, contactEmail: form.contactEmail, contactPhone: form.contactPhone,
        }),
      })
      if (!res.ok) { setFormErr(await errorOf(res, 'The settings weren’t saved. Try again.')); return }
      const d = await res.json() as { paid?: number }
      toast(d.paid ? `Saved. ${d.paid} agent${d.paid === 1 ? '' : 's'} already at a level ${d.paid === 1 ? 'was' : 'were'} paid.` : 'Monthly bonus settings saved', 'success')
      setForm(null)
      load()
    } catch {
      setFormErr('No connection. Check your internet and try again.')
    } finally {
      setSaving(false)
    }
  }

  async function act(period: string, action: 'regenerate' | 'email') {
    setBusy(`${period}:${action}`)
    try {
      const res = await fetch(`/api/admin/rewards/monthly/winners/${period}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      if (!res.ok) { toast(await errorOf(res, 'That didn’t go through. Try again.'), 'error'); return }
      if (action === 'regenerate') { toast('Pictures redrawn', 'success'); setStamp(Date.now()) }
      else {
        const { result } = await res.json() as { result?: string }
        toast(result === 'sent' ? 'Emailed to the agent' : 'Not emailed. See the note under the pictures.', result === 'sent' ? 'success' : 'error')
      }
      load()
    } catch {
      toast('No connection. Check your internet and try again.', 'error')
    } finally {
      setBusy(null)
    }
  }

  if (failed && !data) return <section className="card"><LoadError what="the monthly bonus" onRetry={load} /></section>
  const s = data?.settings
  const tiers = s?.tiers ?? []
  const tierHint = form ? tiersProblem(form.tiers) : ''
  const formBad = form && (!form.tiers.length || !!tierHint || !(Number(form.winnerMin) >= 1) || !form.signatoryName.trim())
  const setTier = (i: number, patch: Partial<FormTier>) => form && setForm({ ...form, tiers: form.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) })
  function addTier() {
    if (!form || form.tiers.length >= MAX_TIERS) return
    const last = form.tiers[form.tiers.length - 1]
    // Suggest the next step up in the same pattern; the admin can change it.
    const prev = form.tiers[form.tiers.length - 2]
    const stepC = last && prev ? Number(last.customers) - Number(prev.customers) : Number(last?.customers) || 10
    const stepA = last && prev ? Number(last.amount) - Number(prev.amount) : Number(last?.amount) || 5000
    setForm({ ...form, tiers: [...form.tiers, last ? { customers: String(Number(last.customers) + stepC), amount: String(Number(last.amount) + stepA) } : { customers: '10', amount: '5000' }] })
  }
  /** The level an agent is working towards, or the top one once reached. */
  const target = (n: number) => tiers.find(t => n < t.customers) ?? tiers[tiers.length - 1]

  return (
    <>
      <section className="card am-section" aria-labelledby="ma-set-h">
        <div className="card-hd">
          <div>
            <h3 id="ma-set-h">Settings</h3>
            <p className="am-card-sub">A bonus for every agent who reaches a level, and one Agent of the Month. Only customers’ own first savings count, not ones the agent pays in.</p>
          </div>
          <button type="button" className="btn btn-sm btn-outline" onClick={openEdit} disabled={!data}>Edit</button>
        </div>
        {!s ? <TableSkeleton rows={2} cols={4} /> : (
          <dl className="ma-facts">
            <div><dt>Status</dt><dd><span className={`bdg ${s.enabled ? 'bdg-g' : 'bdg-grey'}`}>{s.enabled ? 'On' : 'Off'}</span></dd></div>
            <div><dt>Bonus levels</dt><dd>{s.tiers.map(t => <span key={t.customers} className="ui-block">{naira(t.amount)} at {t.customers} new savers</span>)}</dd></div>
            <div><dt>Agent of the Month</dt><dd>Most new savers, at least {s.winnerMin}</dd></div>
          </dl>
        )}
      </section>

      <section className="card am-section" aria-labelledby="ma-month-h">
        <div className="card-hd">
          <div>
            <h3 id="ma-month-h">{data ? monthName(data.period) : 'This month'}</h3>
            <p className="am-card-sub">Agents whose customers started saving this month, most first.</p>
          </div>
        </div>
        {loading && !data ? <TableSkeleton rows={4} cols={3} />
          : !data?.leaderboard.length ? <Empty icon="history" title="No customers have started saving this month yet" />
          : (
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Agent</th><th>Customers</th><th>Bonus</th></tr></thead>
                <tbody>
                  {data.leaderboard.map(r => (
                    <tr key={r.agentId}>
                      <td><span className="td-name ui-block">{r.name}</span><span className="td-sub ui-block">{r.agentCode}</span></td>
                      <td data-label="Customers">
                        <div className="ma-progress">
                          <span className="ma-count">{r.counted} / {target(r.counted)?.customers ?? 0}</span>
                          <span className="ma-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.round(r.counted / (target(r.counted)?.customers || 1) * 100))}%` }} /></span>
                        </div>
                      </td>
                      <td data-label="Bonus"><span className={`bdg ${r.bonusPaid > 0 ? 'bdg-g' : 'bdg-grey'}`}>{r.bonusPaid > 0 ? `${naira(r.bonusPaid)} paid` : 'Not yet'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <section className="card am-section" aria-labelledby="ma-win-h">
        <div className="card-hd">
          <div>
            <h3 id="ma-win-h">Agent of the Month</h3>
            <p className="am-card-sub">Chosen on the 1st for the month before: most customers who started saving. The picture and certificate are emailed to the agent.</p>
          </div>
        </div>
        {loading && !data ? <TableSkeleton rows={2} cols={2} />
          : !data?.winners.length ? <Empty icon="gift" title="No Agent of the Month yet" text="The first one is chosen on the 1st of the month after the bonus is switched on." />
          : data.winners.map(w => {
            const base = `/api/admin/rewards/monthly/winners/${w.period}`
            return (
              <article key={w.period} className="ma-winner">
                <div className="ma-winner-hd">
                  <div>
                    <span className="td-sub ui-block">{monthName(w.period)}</span>
                    <span className="td-name ui-block">{w.agent.name}</span>
                    <span className="td-sub ui-block">{w.agent.agentId} · {w.agent.location} · {w.customersCounted} customers</span>
                  </div>
                  <span className={`bdg ${w.emailedAt ? 'bdg-g' : 'bdg-grey'}`}>{w.emailedAt ? `Emailed ${shortDate(w.emailedAt)}` : 'Not emailed'}</span>
                </div>
                {w.emailNote && <p className="am-muted ma-note">{w.emailNote}</p>}
                {w.hasPictures ? (
                  <div className="ma-pics">
                    <a href={`${base}/flyer.jpg?download=1`} className="ma-pic"><img src={`${base}/flyer.jpg?v=${stamp}`} alt={`Star Achiever picture for ${w.agent.name}`} loading="lazy" /><span>Download picture</span></a>
                    <a href={`${base}/certificate.jpg?download=1`} className="ma-pic"><img src={`${base}/certificate.jpg?v=${stamp}`} alt={`Certificate for ${w.agent.name}`} loading="lazy" /><span>Download certificate</span></a>
                  </div>
                ) : <p className="am-muted ma-note">The pictures aren’t ready. Redraw them.</p>}
                <div className="a-row-actions ma-actions">
                  <button type="button" className="btn btn-sm btn-outline" disabled={!!busy} onClick={() => act(w.period, 'regenerate')}>{busy === `${w.period}:regenerate` ? 'Redrawing…' : 'Redraw'}</button>
                  <button type="button" className="btn btn-sm btn-outline" disabled={!!busy || !w.hasPictures} onClick={() => act(w.period, 'email')}>{busy === `${w.period}:email` ? 'Sending…' : 'Email again'}</button>
                </div>
              </article>
            )
          })}
      </section>

      <section className="card" aria-labelledby="ma-paid-h">
        <div className="card-hd"><div><h3 id="ma-paid-h">Bonuses paid</h3><p className="am-card-sub">The latest 100.</p></div></div>
        {loading && !data ? <TableSkeleton rows={3} cols={4} />
          : !data?.awards.length ? <Empty icon="commission" title="No bonuses paid yet" />
          : (
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Agent</th><th>Month</th><th>Level</th><th className="num">Customers</th><th className="num">Bonus</th><th>Paid</th></tr></thead>
                <tbody>
                  {data.awards.map(a => (
                    <tr key={a.id}>
                      <td><span className="td-name ui-block">{a.agent.name}</span><span className="td-sub ui-block">{a.agent.agentId}</span></td>
                      <td data-label="Month">{monthName(a.period)}</td>
                      <td data-label="Level">{a.tier}</td>
                      <td className="num" data-label="Customers">{a.customersCounted}</td>
                      <td className="num am-strong" data-label="Bonus">{naira(a.amount)}</td>
                      <td className="am-muted am-nowrap" data-label="Paid">{shortDate(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
      {failed && data && <p className="a-alert a-alert-a am-refresh-err" role="status">We couldn’t refresh the monthly bonus. <button type="button" className="card-link" onClick={load}>Try again</button></p>}

      {form && (
        <Modal icon="gift" title="Bonus and Agent of the Month" sub="Changes apply from now. Bonuses already paid don’t change." error={formErr || undefined}
          onClose={() => setForm(null)} busy={saving}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={save} disabled={saving || !!formBad}>{saving ? 'Saving…' : 'Save'}</button>
          </>}>
          <form onSubmit={e => { e.preventDefault(); if (!formBad) save() }} noValidate>
            <label className="cs-check ma-on">
              <input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />
              <span>Pay the monthly bonus and choose an Agent of the Month</span>
            </label>
            <h4 className="ma-form-h">Monthly bonus</h4>
            <p className="ma-form-sub">New savers are customers who make their first saving that month. The bonus is the month’s total at that level: an agent who reaches a higher level is paid the difference.</p>
            {form.tiers.map((t, i) => (
              <fieldset key={i} className="ma-tier">
                <legend>Level {i + 1}</legend>
                <div className="am-2col">
                  <Field id={`ma-req-${i}`} label="New savers">
                    <input id={`ma-req-${i}`} className="a-input" type="tel" inputMode="numeric" value={t.customers} onKeyDown={blockMinus} onChange={e => setTier(i, { customers: digits(e.target.value) })} />
                  </Field>
                  <Field id={`ma-amt-${i}`} label="Bonus">
                    <div className="am-money"><span aria-hidden="true">₦</span>
                      <input id={`ma-amt-${i}`} className="a-input" type="tel" inputMode="numeric" value={withCommas(t.amount)} onKeyDown={blockMinus} onChange={e => setTier(i, { amount: digits(e.target.value) })} />
                    </div>
                  </Field>
                </div>
                {form.tiers.length > 1 && (
                  <button type="button" className="btn btn-sm btn-outline ma-tier-remove" onClick={() => setForm({ ...form, tiers: form.tiers.filter((_, j) => j !== i) })}>Remove level {i + 1}</button>
                )}
              </fieldset>
            ))}
            {tierHint && <p className="am-muted ma-note" role="status">{tierHint}</p>}
            {form.tiers.length < MAX_TIERS && <button type="button" className="btn btn-sm btn-outline ma-tier-add" onClick={addTier}>Add level</button>}
            <h4 className="ma-form-h">Agent of the Month</h4>
            <p className="ma-form-sub">The one agent with the most new savers in the month wins.</p>
            <Field id="ma-min" label="Smallest number to win" hint="At 1, every month has a winner. Raise it so a quiet month has no winner.">
              <input id="ma-min" className="a-input" type="tel" inputMode="numeric" value={form.winnerMin} onKeyDown={blockMinus} onChange={e => setForm({ ...form, winnerMin: digits(e.target.value) })} />
            </Field>
            <h4 className="ma-form-h">Picture and certificate</h4>
            <Field id="ma-sig" label="Certificate signed by">
              <input id="ma-sig" className="a-input" value={form.signatoryName} maxLength={100} onChange={e => setForm({ ...form, signatoryName: e.target.value })} />
            </Field>
            <Field id="ma-sigimg" label="Signature picture" hint={form.signatureImage ? 'Your uploaded signature is used.' : 'The built-in signature is used.'}>
              <div className="a-row-actions">
                <input id="ma-sigimg" type="file" accept="image/png,image/jpeg" onChange={e => pickSignature(e.target.files?.[0])} />
                {form.signatureImage && <button type="button" className="btn btn-sm btn-outline" onClick={() => setForm({ ...form, signatureImage: null })}>Use built-in</button>}
              </div>
            </Field>
            <div className="am-2col">
              <Field id="ma-email" label="Email on the picture">
                <input id="ma-email" className="a-input" type="email" value={form.contactEmail} maxLength={100} onChange={e => setForm({ ...form, contactEmail: e.target.value })} />
              </Field>
              <Field id="ma-phone" label="Phone on the picture">
                <input id="ma-phone" className="a-input" type="tel" value={form.contactPhone} maxLength={100} onChange={e => setForm({ ...form, contactPhone: e.target.value })} />
              </Field>
            </div>
          </form>
        </Modal>
      )}
      {toastNode}
    </>
  )
}
