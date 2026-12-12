'use client'

// Spin & Win: the public wheel for people new to Vochus. One spin per device; the server picks the result.
// A win is held for the winner once they give their email, and signing up through the link pays it in.
import { useCallback, useEffect, useRef, useState } from 'react'
import Wheel, { type WheelSlice } from '@/components/spin/Wheel'
import { formatNaira } from '@/lib/format'
import { spinDeviceHeader } from '@/components/spin/device'

type Play = { status: string; label: string; kind: string; amount: number; heldUntil: string | null; sliceId: string | null; link: string | null }
type State = { open: boolean; slices: (WheelSlice & { kind: string })[]; holdHours: number; play: Play | null; blocked?: boolean }
type SpinReply = { sliceId: string; label: string; kind: string; amount: number; status: string }

const naira = (n: number) => formatNaira(n, { minor: false })
const deadline = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos',
}) + ' (Nigeria time)'

export default function SpinPage() {
  const [state, setState] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [spinning, setSpinning] = useState(false)
  const [target, setTarget] = useState<{ sliceId: string; nonce: number } | null>(null)
  const [pending, setPending] = useState<SpinReply | null>(null)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [claiming, setClaiming] = useState(false)
  const [claimErr, setClaimErr] = useState('')
  const resultRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/spin', { cache: 'no-store', headers: { 'x-spin-device': await spinDeviceHeader() } })
      if (!res.ok) throw new Error()
      setState(await res.json() as State)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => { load() }, [load])

  const doSpin = async () => {
    if (spinning) return
    setError(''); setSpinning(true)
    try {
      const res = await fetch('/api/spin', { method: 'POST', headers: { 'x-spin-device': await spinDeviceHeader() } })
      const d = await res.json().catch(() => ({})) as SpinReply & { error?: string; code?: string }
      if (res.status === 403 && d.code === 'blocked') { setSpinning(false); if (state) setState({ ...state, blocked: true }); return }
      if (!res.ok) { setError(d.error ?? 'We couldn’t spin the wheel. Try again.'); setSpinning(false); load(); return }
      setPending(d)
      setTarget({ sliceId: d.sliceId, nonce: Date.now() })
    } catch {
      setError('We couldn’t reach Vochus. Check your connection and try again.'); setSpinning(false)
    }
  }

  const landed = () => {
    setSpinning(false)
    if (pending && state) {
      setState({ ...state, play: { status: pending.status, label: pending.label, kind: pending.kind, amount: pending.amount, heldUntil: null, sliceId: pending.sliceId, link: null } })
      setPending(null)
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
    }
  }

  const claim = async (e: React.FormEvent) => {
    e.preventDefault()
    const v = email.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { setClaimErr('Enter a valid email address.'); return }
    setClaiming(true); setClaimErr('')
    try {
      const res = await fetch('/api/spin/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-spin-device': await spinDeviceHeader() }, body: JSON.stringify({ email: v }) })
      const d = await res.json().catch(() => ({})) as { error?: string; code?: string; link?: string; heldUntil?: string; amount?: number }
      if (!res.ok) {
        setClaimErr(d.error ?? 'We couldn’t hold your prize. Try again.')
        if (d.code === 'pool_empty' || d.code === 'already_held') load()
        return
      }
      if (state?.play) setState({ ...state, play: { ...state.play, status: 'Held', heldUntil: d.heldUntil ?? null, link: d.link ?? null } })
    } catch { setClaimErr('We couldn’t reach Vochus. Check your connection and try again.') }
    finally { setClaiming(false) }
  }

  if (failed && !state) {
    return (
      <div className="sw-page"><Top />
        <div className="sw-center"><div><p>We couldn’t load Spin &amp; Win.</p><button type="button" className="sw-retry" onClick={load}>Try again</button></div></div>
      </div>
    )
  }
  if (!state) return <div className="sw-page"><Top /><div className="sw-center" aria-busy="true"><p>Loading…</p></div></div>

  const play = state.play
  const blocked = !!state.blocked && (!play || play.status === 'Again')
  const canSpin = state.open && !blocked && (!play || play.status === 'Again') && !spinning
  const showResult = !spinning && !!play && play.status !== 'Again'

  return (
    <div className="sw-page">
      <Top />
      <main className="sw-main">
        <section className="sw-intro">
          <span className="sw-kicker">New to Vochus?</span>
          <h1>Spin &amp; Win</h1>
          <p>Spin the wheel for a cash prize. Sign up to claim it and send it to your bank.</p>
        </section>

        {state.slices.length > 0 && (
          <div className="sw-card">
            <div className={blocked ? 'sw-wheel-off' : undefined}><Wheel slices={state.slices} target={target} onDone={landed} /></div>
            {blocked && (
              <div className="sw-blocked" role="alert">
                <span className="sw-blocked-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></svg>
                </span>
                <h2>This device can’t spin</h2>
                <p>We noticed more than one try from this device, so Spin &amp; Win is closed for it. It’s one spin per person.</p>
                <p className="sw-small">If you think this is a mistake, contact Vochus support.</p>
              </div>
            )}
            {!blocked && (!play || play.status === 'Again') && (
              <>
                <button type="button" className="sw-spin" onClick={doSpin} disabled={!canSpin}>
                  {spinning ? 'Spinning…' : play?.status === 'Again' ? 'Spin again' : 'Spin the wheel'}
                </button>
                {!state.open && <p className="sw-hint">Spin &amp; Win is closed right now. Check back soon.</p>}
                {state.open && <p className="sw-hint">{play?.status === 'Again' ? 'You earned another spin.' : 'One spin per person.'}</p>}
              </>
            )}
            {error && <p className="sw-err" role="alert">{error}</p>}
          </div>
        )}
        {state.slices.length === 0 && <div className="sw-card sw-result"><h2>Spin &amp; Win is closed</h2><p>Check back soon.</p></div>}

        <div ref={resultRef} aria-live="polite">
          {showResult && play && <Result play={play} holdHours={state.holdHours} email={email} setEmail={setEmail} claim={claim} claiming={claiming} claimErr={claimErr} />}
        </div>

        <section className="sw-card" aria-labelledby="sw-how">
          <h3 id="sw-how">How it works</h3>
          <ol className="sw-steps">
            <li><b>1</b><span>Spin the wheel once.</span></li>
            <li><b>2</b><span>If you win, enter your email to hold your prize for {state.holdHours} hours.</span></li>
            <li><b>3</b><span>Sign up with that email. The prize goes into your account and you can send it to your bank straight away.</span></li>
          </ol>
          <p className="sw-small">For people new to Vochus Easy Save. One prize per person: each account needs its own phone number, email and bank account. More than one try from the same device closes Spin &amp; Win for it. A prize not claimed in time goes back into the prize pool.</p>
        </section>
      </main>
    </div>
  )
}

function Top() {
  return (
    <header className="sw-top">
      <a className="sw-brand" href="/">Vochus Easy Save</a>
      <a className="sw-signin" href="/customer/login">Sign in</a>
    </header>
  )
}

function Result({ play, holdHours, email, setEmail, claim, claiming, claimErr }: {
  play: Play; holdHours: number; email: string; setEmail: (v: string) => void
  claim: (e: React.FormEvent) => void; claiming: boolean; claimErr: string
}) {
  if (play.status === 'Won') {
    return (
      <div className="sw-card sw-result">
        <h2>You won</h2>
        <div className="sw-amount">{naira(play.amount)}</div>
        <p>Enter your email and we’ll hold your prize for {holdHours} hours while you sign up.</p>
        <form className="sw-form" onSubmit={claim} noValidate>
          <label htmlFor="sw-email">Your email</label>
          <input id="sw-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}
            placeholder="you@example.com" aria-invalid={!!claimErr} aria-describedby={claimErr ? 'sw-email-err' : undefined} />
          {claimErr && <p className="sw-err" id="sw-email-err" role="alert">{claimErr}</p>}
          <button type="submit" className="sw-spin" disabled={claiming}>{claiming ? 'Holding your prize…' : 'Claim my prize'}</button>
        </form>
      </div>
    )
  }
  if (play.status === 'Held') {
    return (
      <div className="sw-card sw-result">
        <h2>Your prize is waiting</h2>
        <div className="sw-amount">{naira(play.amount)}</div>
        <p>We’ve also sent the link to your email. Sign up with that email to claim it.</p>
        {play.heldUntil && <span className="sw-deadline">Claim by {deadline(play.heldUntil)}</span>}
        {play.link && <a className="sw-link-btn" href={play.link}>Sign up and claim</a>}
      </div>
    )
  }
  if (play.status === 'Claimed') {
    return (
      <div className="sw-card sw-result">
        <h2>Prize claimed</h2>
        <p>Your {naira(play.amount)} is in your account.</p>
        <a className="sw-link-btn" href="/customer/login">Sign in</a>
      </div>
    )
  }
  if (play.status === 'Expired') {
    return <div className="sw-card sw-result"><h2>Your prize ran out of time</h2><p>It wasn’t claimed in time, so it went back into the prize pool.</p></div>
  }
  if (play.status === 'Lost') {
    return <div className="sw-card sw-result"><h2>No prize this time</h2><p>Thanks for playing Vochus Spin &amp; Win.</p></div>
  }
  return null
}
