'use client'

// The customer's referral page: their code to share, the referral bonus they've earned, and moving it into savings
// or (online customers) withdrawing it to a bank. Cash customers collect theirs in cash from their agent.
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import CustomerBottomNav from '@/components/customer/CustomerBottomNav'
import BankSelect from '@/components/ui/BankSelect'
import EmptyState from '@/components/ui/EmptyState'
import { FieldError, FormError } from '@/components/ui/FormErrors'
import { FormSkeleton } from '@/components/ui/Skeleton'
import { Icons } from '@/components/ui/icons'
import { NIGERIAN_BANKS } from '@/lib/banks'
import { formatDate, formatNaira } from '@/lib/format'
import { ENTRY_LABEL, parseAmount, type ReferralData } from '@/components/ReferralShared'

type Mode = null | 'move' | 'withdraw'

export default function ReferralPage() {
  const router = useRouter()
  const [data, setData] = useState<ReferralData | null>(null)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<Mode>(null)
  const [amount, setAmount] = useState('')
  const [planId, setPlanId] = useState('')
  const [useSaved, setUseSaved] = useState(true)
  const [bank, setBank] = useState<{ code: string; name: string } | null>(null)
  const [acct, setAcct] = useState('')
  const [acctName, setAcctName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/customer/referral', { cache: 'no-store' })
      if (res.status === 401) { router.replace('/customer/login'); return }
      if (!res.ok) throw new Error()
      setData(await res.json() as ReferralData)
    } catch { setFailed(true) }
  }, [router])
  useEffect(() => { load() }, [load])

  const header = (
    <header className="ui-topbar">
      <button type="button" className="ui-icon-btn" onClick={() => router.push('/customer/dashboard')} aria-label="Back to home">
        <Icons.back size={22} aria-hidden="true" />
      </button>
      <div className="ui-topbar-main"><h1 className="ui-topbar-title">Refer and earn</h1></div>
    </header>
  )

  if (failed && !data) return (
    <div className="ui-screen">
      {header}
      <main className="ui-container">
        <section className="ui-card">
          <EmptyState icon="error" tone="danger" title="Couldn’t load your referral bonus" text="Check your internet connection and try again."
            action={<button type="button" className="ui-btn ui-btn--primary" onClick={load}>Try again</button>} />
        </section>
      </main>
      <CustomerBottomNav />
    </div>
  )
  if (!data) return <FormSkeleton label="Loading your referral bonus" />

  const open = (m: Mode) => {
    setMode(m); setError(''); setDone('')
    setAmount(data.balance > 0 ? String(data.balance) : '')
    setPlanId(data.plans[0]?.id ?? '')
    setUseSaved(!!data.lastBank)
  }

  async function copy() {
    if (!data) return
    const text = `Join me on Vochus Easy Save. Ask my agent to sign you up and give them my referral code: ${data.code}`
    try {
      if (navigator.share) { await navigator.share({ text }); return }
      await navigator.clipboard.writeText(data.code)
      setCopied(true); setTimeout(() => setCopied(false), 2500)
    } catch { /* closed the share sheet */ }
  }

  async function submit() {
    if (!data || busy) return
    const amt = parseAmount(amount)
    if (!(amt > 0)) { setError('Enter an amount.'); return }
    if (amt > data.balance) { setError(`You have ${formatNaira(data.balance)} in your referral bonus.`); return }
    let body: Record<string, unknown>
    if (mode === 'move') {
      if (!planId) { setError('Choose a plan.'); return }
      body = { planId, amount: amt }
    } else {
      const saved = useSaved && data.lastBank
      const b = saved ? { bankCode: data.lastBank!.bankCode, accountNumber: data.lastBank!.accountNumber, accountName: data.lastBank!.accountName }
        : { bankCode: bank?.code ?? '', accountNumber: acct, accountName: acctName.trim() }
      if (!b.bankCode) { setError('Choose your bank.'); return }
      if (!/^\d{10}$/.test(b.accountNumber)) { setError('Enter your 10-digit account number.'); return }
      if (!b.accountName) { setError('Enter the account name exactly as it is on the bank account.'); return }
      body = { amount: amt, ...b }
    }
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/customer/referral/${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await res.json().catch(() => null) as { error?: string } | null
      if (!res.ok) { setError(d?.error ?? 'That didn’t go through. Please try again.'); return }
      setDone(mode === 'move' ? `${formatNaira(amt)} moved into your savings.` : `We’ll send ${formatNaira(amt)} to your bank. You’ll get a notice when it’s paid.`)
      setMode(null)
      load()
    } catch { setError('We lost the connection. Check your referral bonus before trying again.') }
    finally { setBusy(false) }
  }

  const online = data.type === 'online'
  const showActions = data.balance > 0

  return (
    <div className="ui-screen">
      {header}
      <main className="ui-container">
        <section className="ui-card rf-code-card">
          <p className="ui-row-sub">Your referral code</p>
          <p className="rf-code" aria-label={`Your referral code is ${data.code.split('').join(' ')}`}>{data.code}</p>
          <button type="button" className="ui-btn ui-btn--primary ui-btn--block" onClick={copy}>
            <Icons.share size={18} aria-hidden="true" /> {copied ? 'Copied' : 'Share code'}
          </button>
          <p className="rf-how">
            {data.on && data.amount > 0
              ? <>Send a friend to your agent with this code. When your agent signs them up and they make their first saving, you get {formatNaira(data.amount, { minor: false })}.</>
              : <>Send a friend to your agent with this code. Referral bonuses are paused right now.</>}
          </p>
        </section>

        <section className="ui-card ui-card--list">
          <dl className="ui-summary">
            <div className="ui-row">
              <dt className="ui-row-main"><span className="ui-row-title">Referral bonus</span><span className="ui-row-sub">Ready to use</span></dt>
              <dd className="ui-row-value rf-balance">{formatNaira(data.balance)}</dd>
            </div>
            <div className="ui-row">
              <dt className="ui-row-main"><span className="ui-row-title">Earned so far</span><span className="ui-row-sub">{data.earnedCount} {data.earnedCount === 1 ? 'friend' : 'friends'} saved</span></dt>
              <dd className="ui-row-value">{formatNaira(data.earned)}</dd>
            </div>
          </dl>
          {showActions && !mode && (
            <div className="rf-actions">
              <button type="button" className="ui-btn ui-btn--primary" disabled={data.plans.length === 0} onClick={() => open('move')}>Move to savings</button>
              {online && <button type="button" className="ui-btn ui-btn--plain" onClick={() => open('withdraw')}>Withdraw</button>}
            </div>
          )}
          {showActions && !mode && data.plans.length === 0 && <p className="rf-note">You have no open plan to move it into.</p>}
          {showActions && !online && !mode && <p className="rf-note">To take it as cash, ask your agent to pay it out. You’ll get a code to give them.</p>}
        </section>

        {done && <p className="rf-done" role="status"><Icons.check size={16} aria-hidden="true" /> {done}</p>}

        {mode && (
          <section className="ui-card rf-form" aria-labelledby="rf-form-h">
            <h2 id="rf-form-h" className="rf-form-h">{mode === 'move' ? 'Move to savings' : 'Withdraw to your bank'}</h2>
            <div className="ag-tf-wrap">
              <div className="ag-tf">
                <label className="ag-tf-label" htmlFor="rf-amt">Amount (₦)</label>
                <input id="rf-amt" className="ag-tf-input ag-tf-num" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} />
              </div>
              <p className="ag-fineprint">Up to {formatNaira(data.balance)}{mode === 'withdraw' ? ', from ₦100' : ''}. No fee.</p>
            </div>

            {mode === 'move' && (
              <div className="ag-radio-group" role="radiogroup" aria-label="Plan to move it into" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                {data.plans.map(p => (
                  <button key={p.id} type="button" role="radio" aria-checked={planId === p.id} className="ag-radio" onClick={() => setPlanId(p.id)}>
                    <span className="ag-radio-icon" aria-hidden="true"><Icons.deposit size={20} /></span>
                    <span className="ag-payee-main"><span className="ui-row-title ui-block">{p.goal}</span></span>
                    <span className="ui-radio" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {mode === 'withdraw' && (<>
              {data.lastBank && (
                <div className="ag-radio-group" role="radiogroup" aria-label="Account to pay into" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                  {[
                    { saved: true, t: data.lastBank.bankName, s: `****${data.lastBank.accountNumber.slice(-4)} · ${data.lastBank.accountName}` },
                    { saved: false, t: 'A different account', s: 'Enter new bank details' },
                  ].map(o => (
                    <button key={String(o.saved)} type="button" role="radio" aria-checked={useSaved === o.saved} className="ag-radio" onClick={() => setUseSaved(o.saved)}>
                      <span className="ag-radio-icon" aria-hidden="true"><Icons.loan size={20} /></span>
                      <span className="ag-payee-main"><span className="ui-row-title ui-block">{o.t}</span><span className="ui-row-sub ui-block">{o.s}</span></span>
                      <span className="ui-radio" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              {!(useSaved && data.lastBank) && (
                <div className="ag-bank-fields">
                  <BankSelect banks={NIGERIAN_BANKS} placeholder="Choose your bank" value={bank} onChange={b => setBank({ code: b.code, name: b.name })} />
                  <div className="ag-tf-wrap">
                    <div className="ag-tf">
                      <label className="ag-tf-label" htmlFor="rf-acct">Account number</label>
                      <input id="rf-acct" className="ag-tf-input ag-tf-num" type="tel" inputMode="numeric" maxLength={10} placeholder="10 digits" value={acct} onChange={e => setAcct(e.target.value.replace(/\D/g, '').slice(0, 10))} />
                    </div>
                  </div>
                  <div className="ag-tf-wrap">
                    <div className="ag-tf">
                      <label className="ag-tf-label" htmlFor="rf-name">Account name</label>
                      <input id="rf-name" className="ag-tf-input" autoComplete="off" autoCapitalize="characters" maxLength={80} placeholder="As it is on the account" value={acctName} onChange={e => setAcctName(e.target.value)} />
                    </div>
                    <p className="ag-fineprint">Type it exactly as your bank shows it. We check it before we pay.</p>
                  </div>
                </div>
              )}
            </>)}

            <FormError message={error} />
            <div className="rf-actions">
              <button type="button" className="ui-btn ui-btn--primary" disabled={busy} onClick={submit}>{busy ? 'Sending…' : mode === 'move' ? 'Move' : 'Withdraw'}</button>
              <button type="button" className="ui-btn ui-btn--plain" disabled={busy} onClick={() => { setMode(null); setError('') }}>Cancel</button>
            </div>
          </section>
        )}

        {data.waiting.length > 0 && (<>
          <div className="ui-section-head"><h2>Waiting to be paid</h2></div>
          <section className="ui-card ui-card--list">
            {data.waiting.map(w => (
              <div key={w.ref} className="ui-row">
                <span className="ui-row-main"><span className="ui-row-title">To {w.bank}</span><span className="ui-row-sub">Asked {formatDate(w.requestedAt)}</span></span>
                <span className="ui-row-value">{formatNaira(w.amount)}</span>
              </div>
            ))}
          </section>
        </>)}

        <div className="ui-section-head"><h2>History</h2></div>
        <section className="ui-card ui-card--list">
          {data.entries.length === 0
            ? <EmptyState icon="gift" title="No referral bonus yet" text="When someone you sent to your agent makes their first saving, your bonus shows here." />
            : data.entries.map(e => {
              const l = ENTRY_LABEL[e.type] ?? { label: e.type, sign: '' }
              return (
                <div key={e.ref} className="ui-row">
                  <span className="ui-row-main"><span className="ui-row-title">{l.label}</span><span className="ui-row-sub">{formatDate(e.createdAt)}</span></span>
                  <span className={`ui-row-value${l.sign === '+' ? ' ui-amount--positive' : ''}`}>{l.sign}{formatNaira(e.amount)}</span>
                </div>
              )
            })}
        </section>
      </main>
      <CustomerBottomNav />
    </div>
  )
}
