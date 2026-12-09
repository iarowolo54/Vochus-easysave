'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import CustomerBottomNav from '@/components/customer/CustomerBottomNav'
import BankSelect from '@/components/ui/BankSelect'
import { NIGERIAN_BANKS } from '@/lib/banks'
import { cleanAccountName } from '@/lib/payout-account'
import CodeBoxes from '@/components/ui/CodeBoxes'
import EmptyState from '@/components/ui/EmptyState'
import { FieldError, FormError } from '@/components/ui/FormErrors'
import ListRow from '@/components/ui/ListRow'
import { HomeSkeleton } from '@/components/ui/Skeleton'
import { Icons } from '@/components/ui/icons'
import { formatDate, formatNaira } from '@/lib/format'
import { DEFAULT_FLEXIBLE_SETTINGS, flexibleDeduction, isFlexible } from '@/lib/flexible-savings'
import { useFlexibleTerms } from '@/lib/use-flexible-terms'
import { IN_FLIGHT_REDEMPTION_STATUSES } from '@/lib/redemption-statuses'

type Redemption = {
  id: string; ref: string; status: string; balance: number; penalty: number
  netPayout: number; requestedAt: string; token?: string; tokenExpiry?: string
  reason: string; type: string; expired?: boolean
}
type Plan = { onlineFee?: number; onlineFeePct?: number; onlineEarlyFee?: number; onlineEarlyPct?: number; ajoFee?: number; ajoFeePct?: number; source?: string; balance: number; interest?: number; dailyAmount: number; cadence?: string; maturityDate: string; hasCashDeposit?: boolean; goal?: string }
type Result = { balance?: number; netPayout?: number }
type SavedAccount = { bankCode: string; bankName: string; accountNumber: string; accountName: string }
type FieldErrors = { reason?: string; bank?: string; acct?: string; name?: string }
// The page's own order, so the first missing box is the one we scroll to.
const FIELD_IDS: [keyof FieldErrors, string][] = [['reason', 'redeem-reason'], ['bank', 'redeem-bank'], ['acct', 'acct'], ['name', 'acct-name']]

const REASONS = ['Plan matured', 'Medical emergency', 'School fees', 'Business need', 'Personal emergency', 'Other']

// Where a request is, in order. The customer confirms their code, then the agent and Vochus approve.
const STEPS = ['Request sent', 'Code confirmed', 'Agent approval', 'Final approval and payment']
// AwaitingOTP and Finalizing are the payout being sent, so the last step is still the current one.
const CURRENT_STEP: Record<string, number> = { Pending: 1, TokenValidated: 2, AgentApproved: 3, AwaitingOTP: 3, Finalizing: 3, Approved: 4 }
// "In progress" for the customer excludes Approved: that payout is already done (the final step in
// CURRENT_STEP), so it must not hijack the hero CTA or make a paid row re-openable.
const OPEN_REDEMPTION_STATUSES = IN_FLIGHT_REDEMPTION_STATUSES.filter(s => s !== 'Approved')

function statusTone(s: string): 'success' | 'danger' | 'warn' {
  return s === 'Approved' ? 'success' : s === 'Rejected' || s === 'Cancelled' ? 'danger' : 'warn'
}
function statusLabel(s: string) {
  if (s === 'Pending') return 'Needs your code'
  if (s === 'TokenValidated') return 'With your agent'
  if (s === 'AgentApproved') return 'Final approval'
  if (s === 'AwaitingOTP') return 'Processing payout'
  if (s === 'Finalizing') return 'Finalizing payout'
  if (s === 'Approved') return 'Paid'
  if (s === 'Rejected') return 'Declined'
  if (s === 'Cancelled') return 'Cancelled by your agent'
  return s
}

/** Where the collection code was sent, said plainly. */
function codeWhere(sentBy: string[]): string {
  const email = sentBy.includes('email'), sms = sentBy.includes('sms')
  if (email && sms) return 'We sent your code by text message and email.'
  return email ? 'We sent your code to your email.' : 'We sent your code by text message.'
}

export default function CustomerRedeemPage() {
  const planIdRef = useRef<string | null>(null)
  const flexTerms = useFlexibleTerms()
  const router = useRouter()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [redemptions, setRedemptions] = useState<Redemption[]>([])
  const [loading, setLoading] = useState(true)
  const [step, setStep] = useState<'idle' | 'form' | 'token' | 'done' | 'resume-token' | 'awaiting'>('idle')
  // Where the new code went ('email', 'sms'), so the customer knows where to look.
  const [sentBy, setSentBy] = useState<string[]>([])
  const [reason, setReason] = useState('')
  const [useBankTransfer, setUseBankTransfer] = useState(false)
  // Online savers redeem to a bank account only; cash from an agent is for offline (cash) savers.
  const [isOnline, setIsOnline] = useState(false)
  const [bankCode, setBankCode] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [accountName, setAccountName] = useState('')
  const [bankName, setBankName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [token, setToken] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [currentRef, setCurrentRef] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [fieldErr, setFieldErr] = useState<FieldErrors>({})
  // The account they were last paid into; while chosen, the form sends it and hides the bank boxes.
  const [savedAccount, setSavedAccount] = useState<SavedAccount | null>(null)
  const [useSaved, setUseSaved] = useState(false)
  const [selectedRedemption, setSelectedRedemption] = useState<Redemption | null>(null)
  // Opening the page failed: say so, rather than "nothing to redeem".
  const [loadFailed, setLoadFailed] = useState(false)
  // A calm note on the code screen when we picked up a request whose answer the phone never got.
  const [notice, setNotice] = useState('')
  // Red code boxes only when the server said the code was wrong, not when the connection dropped.
  const [codeWrong, setCodeWrong] = useState(false)

  const redeemUrl = () => `/api/customer/redeem${planIdRef.current ? `?planId=${encodeURIComponent(planIdRef.current)}` : ''}`

  const load = useCallback(async () => {
    // The plan Redeem was opened from; with none named, the customer's newest plan.
    const wantedPlan = new URLSearchParams(window.location.search).get('planId')
    planIdRef.current = wantedPlan
    setLoading(true)
    setLoadFailed(false)
    try {
      const [meRes, rdRes] = await Promise.all([fetch('/api/customer/me', { cache: 'no-store' }), fetch(redeemUrl(), { cache: 'no-store' })])
      if (meRes.status === 401 || rdRes.status === 401) { router.push('/customer/login'); return }
      if (!meRes.ok || !rdRes.ok) throw new Error('load')
      const d = await meRes.json()
      const rd = await rdRes.json() as { redemptions?: Redemption[]; lastAccount?: SavedAccount | null }
      if (d?.type === 'online') { setIsOnline(true); setUseBankTransfer(true) }
      setPlan(wantedPlan ? d.plans?.find((p: { id: string }) => p.id === wantedPlan) ?? d.plan : d.plan)
      setRedemptions(rd.redemptions ?? [])
      if (rd.lastAccount) { setSavedAccount(rd.lastAccount); setUseSaved(true) }
    } catch {
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => { load() }, [load])

  /** This plan's requests, fresh from the server; null when the connection is still down. */
  async function fetchRedemptions(): Promise<Redemption[] | null> {
    try {
      const r = await fetch(redeemUrl(), { cache: 'no-store' })
      if (!r.ok) return null
      const d = await r.json() as { redemptions?: Redemption[] }
      const list = d.redemptions ?? []
      setRedemptions(list)
      return list
    } catch { return null }
  }

  /**
   * The phone lost the answer to "Request redemption", or the server said one is already waiting. The request may well
   * exist and its code be on its way, so look for it and carry on there; never make a second one.
   */
  async function recoverRequest(fallback: string) {
    const open = (await fetchRedemptions())?.find(r => r.status === 'Pending' && !r.expired)
    if (!open) { setError(fallback); return }
    openRedemption(open)
    setNotice('Your request was sent. Enter the code we sent you by text message or email.')
  }

  /** The phone lost the answer to "Confirm request". If the server took the code, the request has moved on. */
  async function recoverConfirm() {
    const mine = (await fetchRedemptions())?.find(r => r.ref === currentRef)
    if (mine && mine.status !== 'Pending') { setStep('done'); return }
    setError('No connection. Your code is still here — check your internet and tap Confirm request again.')
  }

  async function submitRequest() {
    setError('')
    // Each missing box gets its own note, and the page scrolls to the first one, so nothing fails silently.
    const sending = useBankTransfer && useSaved && savedAccount
      ? savedAccount
      : { bankCode, bankName, accountNumber, accountName }
    const errs: FieldErrors = {}
    if (!reason) errs.reason = 'Choose why you’re redeeming.'
    if (useBankTransfer && !(useSaved && savedAccount)) {
      if (!bankCode) errs.bank = 'Choose your bank.'
      if (accountNumber.length === 0) errs.acct = 'Enter your 10-digit account number.'
      else if (accountNumber.length !== 10) errs.acct = `Account numbers have 10 digits. You’ve typed ${accountNumber.length}.`
      if (!cleanAccountName(accountName)) errs.name = 'Enter the name on the account.'
    }
    setFieldErr(errs)
    const first = FIELD_IDS.find(([k]) => errs[k])
    if (first) {
      const el = document.getElementById(first[1])
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (el instanceof HTMLInputElement) el.focus({ preventScroll: true })
      return
    }
    setSubmitting(true)
    try {
      let res: Response
      try {
        res = await fetch('/api/customer/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason,
          ...(planIdRef.current ? { planId: planIdRef.current } : {}),
          ...(useBankTransfer ? { accountNumber: sending.accountNumber, accountName: sending.accountName.trim(), bankCode: sending.bankCode } : {}),
        }),
      })
      } catch {
        await recoverRequest('No connection. Check your internet and try again.')
        return
      }
      const data = await res.json().catch(() => ({}))
      if (res.status === 409) { await recoverRequest(data.error ?? 'You already have a request waiting.'); return }
      if (!res.ok) { setError(data.error ?? 'Your request didn’t go through. Please try again.'); return }
      setToken(data.token)
      setCurrentRef(data.ref)
      setSentBy(Array.isArray(data.sentBy) ? data.sentBy : [])
      setResult(data)
      setTokenInput('')
      setNotice('')
      setStep('token')
    } finally { setSubmitting(false) }
  }

  async function validateToken() {
    setError('')
    setCodeWrong(false)
    setSubmitting(true)
    try {
      let res: Response
      try {
        res = await fetch('/api/customer/redeem', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: currentRef, token: tokenInput }),
        })
      } catch {
        await recoverConfirm()
        return
      }
      const data = await res.json().catch(() => ({}))
      // "Already processed": an earlier tap got through even though the phone never heard back.
      if (res.status === 409) { await recoverConfirm(); return }
      if (!res.ok) { setCodeWrong(true); setError(data.error ?? 'That code didn’t work. Check it and try again.'); return }
      setStep('done')
      setRedemptions(rs => rs.map(r => r.ref === currentRef ? { ...r, status: 'TokenValidated' } : r))
    } finally { setSubmitting(false) }
  }

  function openRedemption(r: Redemption) {
    setError('')
    setNotice('')
    setCodeWrong(false)
    setTokenInput('')
    setSelectedRedemption(r)
    if (r.status === 'Pending') {
      setCurrentRef(r.ref)
      setToken(r.token ?? '')
      setStep('resume-token')
    } else {
      setStep('awaiting')
    }
  }

  function back() {
    if (step !== 'idle') { setStep('idle'); setError(''); setTokenInput(''); setSelectedRedemption(null) }
    else router.push('/customer/dashboard')
  }

  if (loading) return <HomeSkeleton />

  const hasCash = !!plan?.hasCashDeposit
  // Flexible plans: commission (cash plans) and, before the end date, the penalty — the same rule the server applies.
  const flexDeduct = plan && isFlexible(plan.cadence)
    ? flexibleDeduction({ source: plan.source ?? 'self', balance: plan.balance, maturityDate: new Date(plan.maturityDate), at: new Date() }, { ...DEFAULT_FLEXIBLE_SETTINGS, ...flexTerms })
    : null
  const isEarly = flexDeduct ? flexDeduct.early : plan ? new Date() < new Date(plan.maturityDate) : false
  let savingsFee = 0
  if (flexDeduct) savingsFee = flexDeduct.deduction
  // An Ajo pot: the server's figure at the group's locked rate.
  else if (plan?.cadence === 'ajo') savingsFee = plan.ajoFee ?? 0
  // Online (self) plans pay no platform fee; the server waives it, so the preview must too.
  else if (plan && plan.source !== 'self') {
    if (hasCash && plan.cadence !== 'weekly') {
      savingsFee = Math.min(plan.dailyAmount, plan.balance)
    } else {
      const totalRate = plan.cadence === 'weekly'
        ? (hasCash ? 0.075 : 0.035)
        : 0.025
      savingsFee = Math.round(plan.balance * totalRate * 100) / 100
    }
  }
  // Online savers' Platform Fee: the server's figure. Comes on top of a flexible plan's early-stop penalty.
  const onlineFee = plan?.onlineFee ?? 0
  if (plan && onlineFee > 0) savingsFee = Math.min(plan.balance, Math.round((savingsFee + onlineFee) * 100) / 100)
  // The online fee as the server split it: the part every redemption pays, then the early extra on top.
  const onlineEarlyFee = plan?.onlineEarlyFee ?? 0
  const onlineBaseFee = Math.round((onlineFee - onlineEarlyFee) * 100) / 100
  const onlineLines = onlineFee > 0 && <>
    {onlineBaseFee > 0 && <div><dt>Platform Fee ({plan?.onlineFeePct ?? 0}%)</dt><dd className="ag-neg" style={{ whiteSpace: 'nowrap' }}>−{formatNaira(onlineBaseFee)}</dd></div>}
    {onlineEarlyFee > 0 && <div><dt>Early redemption fee ({plan?.onlineEarlyPct ?? 0}%)</dt><dd className="ag-neg" style={{ whiteSpace: 'nowrap' }}>−{formatNaira(onlineEarlyFee)}</dd></div>}
  </>
  const interest = plan?.interest ?? 0
  const netPayout = plan ? Math.round((plan.balance - savingsFee + interest) * 100) / 100 : 0
  const inProgress = redemptions.find(r => OPEN_REDEMPTION_STATUSES.includes(r.status) && !r.expired) ?? null

  const title = step === 'form' ? 'Redeem savings' : step === 'token' || step === 'resume-token' ? 'Confirm your request' : step === 'awaiting' ? 'Your request' : step === 'done' ? 'Request sent' : 'Redeem'

  return (
    <div className="ui-screen">
      <header className="ui-topbar">
        <button type="button" className="ui-icon-btn" onClick={back} aria-label={step === 'idle' ? 'Back to home' : 'Back'}>
          <Icons.back size={24} aria-hidden="true" />
        </button>
        <div className="ui-topbar-main"><h1 className="ui-topbar-title">{title}</h1></div>
      </header>

      <main className="ui-container">
        {step === 'done' ? (
          <section className="ui-card ag-done">
            <span className="ag-sent-icon" aria-hidden="true"><Icons.check size={32} /></span>
            <h2 className="ag-q">Request sent</h2>
            <p className="ag-q-lead">Your agent will check it, then Vochus gives final approval and sends your money. We’ll let you know at each step.</p>
            {result && (
              <dl className="ag-breakdown ag-breakdown--flush">
                <div><dt>Saved</dt><dd>{formatNaira(result.balance ?? 0)}</dd></div>
                <div className="ag-breakdown-total"><dt>You’ll receive</dt><dd>{formatNaira(result.netPayout ?? 0)}</dd></div>
              </dl>
            )}
            <button type="button" className="ui-btn ui-btn--primary ui-btn--block" onClick={() => router.push('/customer/dashboard')}>Back to home</button>
          </section>

        ) : step === 'awaiting' && selectedRedemption ? (
          <>
            <section className="ui-card ag-status-card">
              <span className={`ui-status ui-status--${statusTone(selectedRedemption.status)}`}>{statusLabel(selectedRedemption.status)}</span>
              <p className="ag-status-amount">{formatNaira(selectedRedemption.netPayout ?? 0)}</p>
              <p className="ui-row-sub">Requested {formatDate(selectedRedemption.requestedAt)}</p>
              <ol className="ui-steps">
                {STEPS.map((label, i) => {
                  const current = CURRENT_STEP[selectedRedemption.status] ?? 1
                  const state = i < current ? 'done' : i === current ? 'current' : 'todo'
                  return (
                    <li key={label} className={`ui-step ui-step--${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                      <span className="ui-step-dot" aria-hidden="true">{state === 'done' && <Icons.check size={16} />}</span>
                      <span className="ui-step-label">{label}</span>
                    </li>
                  )
                })}
              </ol>
            </section>
            <dl className="ui-card ag-breakdown ag-breakdown--card">
              <div><dt>Reference</dt><dd className="ag-mono">{selectedRedemption.ref}</dd></div>
              <div><dt>Reason</dt><dd>{selectedRedemption.reason}</dd></div>
            </dl>
          </>

        ) : (step === 'token' || step === 'resume-token') ? (
          <section className="ui-card ag-confirm">
            <h2 className="ag-q">Enter your code to confirm</h2>
            <p className="ag-q-lead">
              {step === 'token' && sentBy.length > 0 && <>{codeWhere(sentBy)} </>}
              This confirms the request is really from you.
            </p>
            {token && (
              <div className="ag-code-show">
                <span className="ui-row-sub">Your code</span>
                <strong>{token}</strong>
              </div>
            )}
            {notice && <div className="ui-banner ui-banner--info" role="status"><Icons.pending size={20} aria-hidden="true" /><div>{notice}</div></div>}
            <FormError message={error} />
            <CodeBoxes value={tokenInput} onChange={v => { setTokenInput(v); setError(''); setCodeWrong(false) }} onComplete={validateToken} label="Confirmation code" error={codeWrong} autoFocus />
            <button type="button" className="ui-btn ui-btn--primary ui-btn--block ag-confirm-btn" disabled={submitting || tokenInput.length !== 6} onClick={validateToken}>
              {submitting ? <><span className="ui-spinner ui-spinner--sm" aria-hidden="true" /> Checking…</> : 'Confirm request'}
            </button>
          </section>

        ) : step === 'form' && plan ? (
          <>
            <section className="ui-card">
              <h2 className="ag-q ag-q--amount"><span className="ag-q-kicker">You’ll receive</span>{formatNaira(netPayout)}</h2>
              {isEarly && <p className="ag-early"><Icons.pending size={16} aria-hidden="true" /> Your plan ends {formatDate(plan.maturityDate)}, so this is an early redemption.</p>}
              <dl className="ag-breakdown">
                <div><dt>Saved</dt><dd>{formatNaira(plan.balance)}</dd></div>
                {flexDeduct ? <>
                  {flexDeduct.commission > 0 && <div><dt>Commission ({flexTerms.cashCommissionPct}%)</dt><dd className="ag-neg">−{formatNaira(flexDeduct.commission)}</dd></div>}
                  {flexDeduct.penalty > 0 && <div><dt>Stopping early ({flexTerms.penaltyPct}%)</dt><dd className="ag-neg">−{formatNaira(flexDeduct.penalty)}</dd></div>}
                {onlineLines}
                </> : onlineFee > 0 ? onlineLines : savingsFee > 0 && <div><dt>{plan.cadence === 'ajo' ? `Platform Fee (${plan.ajoFeePct ?? 0}%)` : 'Platform fee'}</dt><dd className="ag-neg">−{formatNaira(savingsFee)}</dd></div>}
                <div><dt>Interest earned</dt><dd>+{formatNaira(interest)}</dd></div>
                <div className="ag-breakdown-total"><dt>You’ll receive</dt><dd>{formatNaira(netPayout)}</dd></div>
              </dl>

              <p className="ag-label">Why are you redeeming?</p>
              <div id="redeem-reason" tabIndex={-1} className="ag-goal-chips" role="group" aria-label="Reason" aria-describedby={fieldErr.reason ? 'redeem-reason-err' : undefined}>
                {/* "Plan matured" only once it has. */}
                {REASONS.filter(r => !(isEarly && r === 'Plan matured')).map(r => (
                  <button key={r} type="button" className="ag-chip" aria-pressed={reason === r} onClick={() => { setReason(r); setError(''); setFieldErr(f => ({ ...f, reason: undefined })) }}>{r}</button>
                ))}
              </div>
              <FieldError id="redeem-reason-err" message={fieldErr.reason} />

              {isOnline ? (
                <p className="ag-label">Your bank account</p>
              ) : (<>
              <p className="ag-label">How do you want it?</p>
              <div className="ag-radio-group">
                {[
                  { bank: false, t: 'Cash from my agent', s: 'Your agent hands it to you', icon: 'cash' as const },
                  { bank: true, t: 'Bank transfer', s: 'Sent to your bank account', icon: 'loan' as const },
                ].map(o => {
                  const Icon = Icons[o.icon]
                  return (
                    <button key={o.t} type="button" role="radio" aria-checked={useBankTransfer === o.bank} className="ag-radio" onClick={() => { setUseBankTransfer(o.bank); setError(''); setFieldErr(f => ({ reason: f.reason })) }}>
                      <span className="ag-radio-icon" aria-hidden="true"><Icon size={20} /></span>
                      <span className="ag-payee-main">
                        <span className="ui-row-title ui-block">{o.t}</span>
                        <span className="ui-row-sub ui-block">{o.s}</span>
                      </span>
                      <span className="ui-radio" aria-hidden="true" />
                    </button>
                  )
                })}
              </div>
              </>)}

              {useBankTransfer && savedAccount && (
                <div className="ag-radio-group" role="radiogroup" aria-label="Account to pay into" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
                  {[
                    { saved: true, t: savedAccount.bankName, s: `****${savedAccount.accountNumber.slice(-4)}${savedAccount.accountName ? ` · ${savedAccount.accountName}` : ''}` },
                    { saved: false, t: 'A different account', s: 'Enter new bank details' },
                  ].map(o => (
                    <button key={String(o.saved)} type="button" role="radio" aria-checked={useSaved === o.saved} className="ag-radio"
                      onClick={() => { setUseSaved(o.saved); setError(''); setFieldErr(f => ({ reason: f.reason })) }}>
                      <span className="ag-radio-icon" aria-hidden="true"><Icons.loan size={20} /></span>
                      <span className="ag-payee-main">
                        <span className="ui-row-title ui-block">{o.t}</span>
                        <span className="ui-row-sub ui-block">{o.s}</span>
                      </span>
                      <span className="ui-radio" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}

              {useBankTransfer && !(useSaved && savedAccount) && (
                <div className="ag-bank-fields">
                  <div id="redeem-bank" tabIndex={-1}>
                    <BankSelect banks={NIGERIAN_BANKS} placeholder="Choose your bank" value={bankCode ? { code: bankCode, name: bankName } : null}
                      onChange={b => { setBankCode(b.code); setBankName(b.name); setFieldErr(f => ({ ...f, bank: undefined })) }} />
                    <FieldError id="redeem-bank-err" message={fieldErr.bank} />
                  </div>
                  <div className="ag-tf-wrap">
                    <div className={`ag-tf${fieldErr.acct ? ' is-invalid' : ''}`}>
                      <label className="ag-tf-label" htmlFor="acct">Account number</label>
                      <input id="acct" className="ag-tf-input ag-tf-num" type="tel" inputMode="numeric" maxLength={10} placeholder="10 digits"
                        aria-invalid={!!fieldErr.acct} aria-describedby={fieldErr.acct ? 'acct-err' : undefined}
                        value={accountNumber} onChange={e => { setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10)); setFieldErr(f => ({ ...f, acct: undefined })) }} />
                    </div>
                    <FieldError id="acct-err" message={fieldErr.acct} />
                  </div>
                  <div className="ag-tf-wrap">
                    <div className={`ag-tf${fieldErr.name ? ' is-invalid' : ''}`}>
                      <label className="ag-tf-label" htmlFor="acct-name">Account name</label>
                      <input id="acct-name" className="ag-tf-input" autoComplete="off" autoCapitalize="characters" maxLength={80} placeholder="As it is on the account"
                        aria-invalid={!!fieldErr.name} aria-describedby={fieldErr.name ? 'acct-name-err' : undefined}
                        value={accountName} onChange={e => { setAccountName(e.target.value); setFieldErr(f => ({ ...f, name: undefined })) }} />
                    </div>
                    {fieldErr.name ? <FieldError id="acct-name-err" message={fieldErr.name} /> : <p className="ag-fineprint">Type it exactly as your bank shows it. We check it before we pay.</p>}
                  </div>
                </div>
              )}

              <FormError message={error} />
              <button type="button" className="ui-btn ui-btn--primary ui-btn--block ag-confirm-btn" disabled={submitting} onClick={submitRequest}>
                {submitting ? <><span className="ui-spinner ui-spinner--sm" aria-hidden="true" /> Sending…</> : 'Request redemption'}
              </button>
            </section>
            <p className="ui-safety"><Icons.locked size={16} aria-hidden="true" /> Your agent and Vochus both approve every redemption before money is paid.</p>
          </>

        ) : (
          <>
            {loadFailed ? (
              <section className="ui-card">
                <EmptyState icon="error" tone="danger" title="Couldn’t load your savings" text="Check your internet connection and try again."
                  action={<button type="button" className="ui-btn ui-btn--secondary" onClick={load}>Try again</button>} />
              </section>
            ) : plan ? (
              <section className="ui-card ag-collect-hero">
                <span className="ui-eyebrow">{plan.goal ? `${plan.goal} · ` : ''}Available to redeem</span>
                <p className="ag-status-amount">{formatNaira(plan.balance)}</p>
                {plan.balance > 0
                  ? <p className="ui-row-sub">You receive <strong className="ag-strong">{formatNaira(netPayout)}</strong> {savingsFee > 0 ? ` after ${flexDeduct ? (flexDeduct.penalty > 0 ? 'the early-stop charge' : 'the commission') : 'the platform fee'}${interest > 0 ? ' and interest' : ''}` : interest > 0 ? ' including interest' : ''}</p>
                  : <p className="ui-row-sub">Nothing saved in this plan yet. Save first, then you can redeem.</p>}
                {isEarly && plan.balance > 0 && <p className="ag-early"><Icons.pending size={16} aria-hidden="true" /> Ends {formatDate(plan.maturityDate)}. Redeeming now is an early redemption.</p>}
                {inProgress ? (
                  <button type="button" className="ui-btn ui-btn--secondary ui-btn--block" onClick={() => openRedemption(inProgress)}>
                    {inProgress.status === 'Pending' ? 'Enter your code to confirm' : 'See your request'}
                  </button>
                ) : plan.balance > 0 ? (
                  <button type="button" className="ui-btn ui-btn--primary ui-btn--block" onClick={() => { setError(''); setStep('form') }}>Redeem my savings</button>
                ) : null}
              </section>
            ) : (
              <section className="ui-card">
                <EmptyState icon="plan" title="Nothing to redeem" text="You don’t have an active savings plan right now." />
              </section>
            )}

            {redemptions.length > 0 && (
              <>
                <div className="ui-section-head"><h2>Your requests</h2></div>
                <section className="ui-card ui-card--list">
                  {redemptions.map(r => {
                    const clickable = OPEN_REDEMPTION_STATUSES.includes(r.status) && !r.expired
                    const value = (
                      <span className="ui-value-stack ag-txn-value">
                        <span>{formatNaira(r.netPayout ?? 0)}</span>
                        <span className={`ui-status ui-status--sm ui-status--${statusTone(r.status)}`}>{r.expired ? 'Code expired' : statusLabel(r.status)}</span>
                      </span>
                    )
                    return (
                      <ListRow
                        key={r.id}
                        icon="withdraw"
                        title={r.reason || 'Redemption'}
                        sub={formatDate(r.requestedAt)}
                        value={value}
                        onClick={clickable ? () => openRedemption(r) : undefined}
                      />
                    )
                  })}
                </section>
              </>
            )}
          </>
        )}
      </main>

      <CustomerBottomNav />
    </div>
  )
}
