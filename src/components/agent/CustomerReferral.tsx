'use client'

// Agent → customer details: the customer's referral code (to tell them), who referred them, and their referral bonus.
// For a cash customer the agent can pay the bonus out in cash — confirmed with a code sent to the customer — or move it
// into one of their plans. Online customers handle their own bonus.
import { useCallback, useEffect, useState } from 'react'
import CodeBoxes from '@/components/ui/CodeBoxes'
import { FormError } from '@/components/ui/FormErrors'
import { Icons } from '@/components/ui/icons'
import { formatNaira } from '@/lib/format'
import { parseAmount, type ReferralData } from '@/components/ReferralShared'

type Step = null | { kind: 'move' } | { kind: 'pay' } | { kind: 'code'; resetId: string; sentTo: string; amount: number }

export default function CustomerReferral({ customerId, name }: { customerId: string; name: string }) {
  const [data, setData] = useState<ReferralData | null>(null)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [step, setStep] = useState<Step>(null)
  const [amount, setAmount] = useState('')
  const [planId, setPlanId] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const base = `/api/customers/${encodeURIComponent(customerId)}/referral`

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json() as ReferralData)
    } catch { setFailed(true) }
  }, [base])
  useEffect(() => { setData(null); setStep(null); setDone(''); setError(''); load() }, [load])

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const d = await res.json().catch(() => null) as Record<string, unknown> | null
    return { ok: res.ok, d }
  }

  async function act() {
    if (!data || busy || !step) return
    setError('')
    if (step.kind === 'code') {
      if (code.length !== 6) { setError('Enter the 6-digit code the customer received.'); return }
      setBusy(true)
      try {
        const { ok, d } = await post('/payout', { amount: step.amount, resetId: step.resetId, code })
        if (!ok) { setError(String(d?.error ?? 'That didn’t go through. Try again.')); return }
        setDone(`Paid ${formatNaira(step.amount)}. Your wallet got ${formatNaira(step.amount)} back.`)
        setStep(null); setCode(''); load()
      } catch { setError('We lost the connection. Check the bonus before trying again.') } finally { setBusy(false) }
      return
    }
    const amt = parseAmount(amount)
    if (!(amt > 0)) { setError('Enter an amount.'); return }
    if (amt > data.balance) { setError(`They have ${formatNaira(data.balance)} in their referral bonus.`); return }
    if (step.kind === 'move' && !planId) { setError('Choose a plan.'); return }
    setBusy(true)
    try {
      if (step.kind === 'move') {
        const { ok, d } = await post('/move', { planId, amount: amt })
        if (!ok) { setError(String(d?.error ?? 'That didn’t go through. Try again.')); return }
        setDone(`${formatNaira(amt)} moved into their savings.`)
        setStep(null); load()
      } else {
        const { ok, d } = await post('/payout-code', { amount: amt })
        if (!ok || typeof d?.resetId !== 'string') { setError(String(d?.error ?? 'We couldn’t send the code. Try again.')); return }
        setCode('')
        setStep({ kind: 'code', resetId: d.resetId, sentTo: String(d.sentTo ?? ''), amount: amt })
      }
    } catch { setError('We lost the connection. Try again.') } finally { setBusy(false) }
  }

  async function copy() {
    if (!data) return
    try { await navigator.clipboard.writeText(data.code); setCopied(true); setTimeout(() => setCopied(false), 2500) } catch { /* not allowed */ }
  }

  const start = (kind: 'move' | 'pay') => {
    if (!data) return
    setDone(''); setError(''); setAmount(String(data.balance)); setPlanId(data.plans[0]?.id ?? ''); setStep({ kind })
  }

  return (
    <>
      <h3 className="ag-profile-section">Referral</h3>
      {failed && !data ? (
        <p className="ui-note">We couldn’t load the referral details. <button type="button" className="ui-link" onClick={load}>Try again</button></p>
      ) : !data ? (
        <p className="ui-note" aria-busy="true">Loading…</p>
      ) : (<>
        <dl className="ag-set-rows">
          <div>
            <dt>Referral code</dt>
            <dd><span className="rf-card-code">{data.code}</span>{' '}
              <button type="button" className="ui-link" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button></dd>
          </div>
          {data.referredBy && <div><dt>Referred by</dt><dd>{data.referredBy}</dd></div>}
          {!data.referredBy && data.referralDropped && <div><dt>Referred by</dt><dd>{data.referralDropped}</dd></div>}
          <div><dt>Has referred</dt><dd>{data.referredCount} {data.referredCount === 1 ? 'person' : 'people'}</dd></div>
          <div><dt>Referral bonus</dt><dd>{formatNaira(data.balance)}</dd></div>
        </dl>
        {data.type === 'online' && data.balance > 0 && <p className="ui-note">{name} moves or withdraws this from their own app.</p>}
        {done && <p className="rf-done" role="status"><Icons.check size={16} aria-hidden="true" /> {done}</p>}

        {data.type === 'cash' && data.balance > 0 && !step && (
          <div className="ag-profile-actions">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => start('pay')}><Icons.cash size={18} aria-hidden="true" /> Pay out bonus</button>
            <button type="button" className="ui-btn ui-btn--secondary" disabled={data.plans.length === 0} onClick={() => start('move')}><Icons.deposit size={18} aria-hidden="true" /> Move to savings</button>
          </div>
        )}

        {step && (
          <div className="ui-card rf-form">
            {step.kind === 'code' ? (<>
              <p className="rf-form-h">Enter {name}’s code</p>
              <p className="ui-note">We sent a code to {step.sentTo}. Hand over {formatNaira(step.amount)}, then enter the code they read to you.</p>
              <CodeBoxes value={code} onChange={setCode} label="6-digit code" autoFocus />
            </>) : (<>
              <p className="rf-form-h">{step.kind === 'pay' ? 'Pay out bonus in cash' : 'Move bonus to savings'}</p>
              <div className="ag-tf-wrap">
                <div className="ag-tf">
                  <label className="ag-tf-label" htmlFor={`rfa-${customerId}`}>Amount (₦)</label>
                  <input id={`rfa-${customerId}`} className="ag-tf-input ag-tf-num" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} />
                </div>
                <p className="ag-fineprint">{step.kind === 'pay' ? 'We text them a code. Your wallet gets the same amount back.' : `Up to ${formatNaira(data.balance)}. No fee.`}</p>
              </div>
              {step.kind === 'move' && (
                <div className="ag-radio-group" role="radiogroup" aria-label="Plan" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                  {data.plans.map(p => (
                    <button key={p.id} type="button" role="radio" aria-checked={planId === p.id} className="ag-radio" onClick={() => setPlanId(p.id)}>
                      <span className="ag-payee-main"><span className="ui-row-title ui-block">{p.goal}</span></span>
                      <span className="ui-radio" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
            </>)}
            <FormError message={error} />
            <div className="rf-actions">
              <button type="button" className="ui-btn ui-btn--primary" disabled={busy} onClick={act}>
                {busy ? 'Please wait…' : step.kind === 'code' ? 'Confirm paid' : step.kind === 'pay' ? 'Send code' : 'Move'}
              </button>
              <button type="button" className="ui-btn ui-btn--plain" disabled={busy} onClick={() => { setStep(null); setError('') }}>Cancel</button>
            </div>
          </div>
        )}
      </>)}
    </>
  )
}
