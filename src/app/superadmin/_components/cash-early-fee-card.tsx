'use client'

// Super admin: the fee a cash customer pays for redeeming a daily, weekly or monthly plan before it ends, on top of the
// commission fee. Loads and saves on its own; a save needs the approver's PIN.
import { useCallback, useEffect, useState } from 'react'
import type { CashEarlyFee } from '@/lib/cash-early-fee'
import { Field, LoadError, TableSkeleton, nairaKobo, useToast } from './admin-ui'

const SAMPLE = 100000
type Drafts = Record<keyof CashEarlyFee, string>
const toDrafts = (f: CashEarlyFee): Drafts => ({ pct: String(f.pct), agentSharePct: String(f.agentSharePct) })
const cents = (n: number) => Math.round(n * 100) / 100

export function CashEarlyFeeCard() {
  const [saved, setSaved] = useState<CashEarlyFee | null>(null)
  const [drafts, setDrafts] = useState<Drafts>({ pct: '', agentSharePct: '' })
  const [failed, setFailed] = useState(false)
  const [pin, setPin] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [toastNode, toast] = useToast()

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/admin/cash-early-fee', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const { fee } = await res.json() as { fee: CashEarlyFee }
      setSaved(fee); setDrafts(toDrafts(fee))
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { load() }, [load])

  const set = (k: keyof CashEarlyFee, v: string) => { setDrafts(d => ({ ...d, [k]: v })); setErrors(e => ({ ...e, [k]: '' })) }
  const fee = cents(SAMPLE * (Number(drafts.pct) || 0) / 100)
  const agent = cents(fee * (Number(drafts.agentSharePct) || 0) / 100)
  const changed = !!saved && (Number(drafts.pct) !== saved.pct || Number(drafts.agentSharePct) !== saved.agentSharePct)

  async function save() {
    setBusy(true); setError(''); setErrors({})
    try {
      const res = await fetch('/api/admin/cash-early-fee', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...drafts, pin }) })
      const d = await res.json().catch(() => ({})) as { fee?: CashEarlyFee; error?: string; errors?: Record<string, string> }
      if (res.ok && d.fee) { setSaved(d.fee); setDrafts(toDrafts(d.fee)); setPin(''); toast('Early redemption fee saved', 'success'); return }
      setErrors(d.errors ?? {}); setError(d.error ?? 'That didn’t save. Try again.')
    } catch {
      setError('No connection. Check your internet and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card am-section" aria-labelledby="cef-h">
      <div className="card-hd">
        <div>
          <h3 id="cef-h">Cash savers’ early redemption fee</h3>
          <p className="am-card-sub">Taken from the amount saved when a cash customer redeems a daily, weekly or monthly plan before it ends, on top of the commission fee. Flexible plans keep their own early charge. Changes apply to every redemption requested from then on.</p>
        </div>
      </div>
      {failed && !saved ? <LoadError what="the fee" onRetry={load} /> : !saved ? <TableSkeleton rows={2} cols={2} /> : (
        <form onSubmit={e => { e.preventDefault(); if (changed && pin) save() }} noValidate>
          <div className="am-2col">
            <Field id="cef-pct" label="Early redemption fee (%)" error={errors.pct}>
              <input id="cef-pct" className="a-input" type="text" inputMode="decimal" autoComplete="off" value={drafts.pct} aria-invalid={!!errors.pct} onChange={e => set('pct', e.target.value)} />
            </Field>
            <Field id="cef-agent" label="Agent’s share of the fee (%)" error={errors.agentSharePct} hint="The platform keeps the rest.">
              <input id="cef-agent" className="a-input" type="text" inputMode="decimal" autoComplete="off" value={drafts.agentSharePct} aria-invalid={!!errors.agentSharePct} onChange={e => set('agentSharePct', e.target.value)} />
            </Field>
          </div>
          <p className="dlg-note">On {nairaKobo(SAMPLE)} saved and redeemed early: {nairaKobo(fee)} extra, of which the agent gets {nairaKobo(agent)}.</p>
          {changed && <Field id="cef-pin" label="Approval PIN"><input id="cef-pin" className="a-input am-pin" type="password" inputMode="numeric" maxLength={6} autoComplete="off" placeholder="••••" value={pin} onChange={e => setPin(e.target.value)} /></Field>}
          {error && <p className="a-alert a-alert-a" role="alert">{error}</p>}
          <button type="submit" className="btn btn-green" disabled={busy || !changed || !pin}>{busy ? 'Saving…' : 'Save'}</button>
        </form>
      )}
      {toastNode}
    </section>
  )
}
