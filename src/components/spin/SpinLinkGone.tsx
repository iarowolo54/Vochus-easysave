import './spin.css'

/** Why a Spin & Win prize link can't be used: claimed already, ran out of time, or couldn't be checked. */
export type SpinGoneReason = 'claimed' | 'expired' | 'error'

const COPY: Record<SpinGoneReason, { kicker: string; title: string; text: string; points: string[] }> = {
  expired: {
    kicker: 'Prize link ended',
    title: 'This prize ran out of time',
    text: 'A Spin & Win prize is held for a short time after the spin. This one wasn’t claimed in time.',
    points: [
      'The prize went back into the prize pool, so another new saver can win it.',
      'Spin & Win is one spin per new saver.',
    ],
  },
  claimed: {
    kicker: 'Prize already claimed',
    title: 'This prize is already in an account',
    text: 'Someone signed up with this link and the prize was paid into their bonus balance.',
    points: [
      'If that was you, sign in to see your prize or send it to your bank.',
      'A prize link can only be used once.',
    ],
  },
  error: {
    kicker: 'Spin & Win',
    title: 'We couldn’t check your prize',
    text: 'Your prize is safe. We just couldn’t reach Vochus to load it.',
    points: [
      'Check your internet connection.',
      'Then try again, or open the link from your email again.',
    ],
  },
}

export default function SpinLinkGone({ reason }: { reason: SpinGoneReason }) {
  const c = COPY[reason]
  return (
    <div className="sw-page sw-gone">
      <header className="sw-top">
        <a className="sw-brand" href="/">Vochus Easy Save</a>
        <a className="sw-signin" href="/customer/login">Sign in</a>
      </header>
      <main className="sw-gone-main">
        <div className={`sw-gone-art sw-gone-art--${reason}`} aria-hidden="true">
          <svg viewBox="0 0 120 120" className="sw-gone-wheel">
            {[0, 1, 2, 3, 4, 5].map(i => {
              const a = (i * 60 - 90) * Math.PI / 180
              const b = ((i + 1) * 60 - 90) * Math.PI / 180
              const p = (t: number) => `${(60 + 52 * Math.cos(t)).toFixed(2)} ${(60 + 52 * Math.sin(t)).toFixed(2)}`
              return <path key={i} d={`M60 60 L${p(a)} A52 52 0 0 1 ${p(b)} Z`} className={`sw-gone-slice sw-gone-slice--${i % 3}`} />
            })}
            <circle cx="60" cy="60" r="52" fill="none" stroke="#fff" strokeWidth="4" />
            <circle cx="60" cy="60" r="13" fill="#fff" />
          </svg>
          <span className="sw-gone-badge">
            {reason === 'expired' && (
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
            )}
            {reason === 'claimed' && (
              <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            )}
            {reason === 'error' && (
              <svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.05-4.95" /><path d="M19 4.5V8h-3.5" /></svg>
            )}
          </span>
        </div>

        <span className={`sw-kicker sw-gone-kicker--${reason}`}>{c.kicker}</span>
        <h1 className="sw-gone-title">{c.title}</h1>
        <p className="sw-gone-text">{c.text}</p>

        <ul className="sw-gone-points">
          {c.points.map(p => <li key={p}>{p}</li>)}
        </ul>

        <div className="sw-gone-actions">
          {reason === 'claimed' && <a className="sw-link-btn" href="/customer/login">Sign in</a>}
          {reason === 'error' && <button type="button" className="sw-link-btn" onClick={() => window.location.reload()}>Try again</button>}
          <a className={reason === 'expired' ? 'sw-link-btn' : 'sw-ghost-btn'} href="/spin">Back to Spin &amp; Win</a>
        </div>
      </main>
    </div>
  )
}
