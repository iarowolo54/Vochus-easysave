'use client'

// Enrol step 1: the optional referral code. Checked with the server (same agent, active, not their own) so the agent
// knows at once whether it will count; the server checks again when the request is sent and when it's approved.
import { FieldError } from '@/components/ui/FormErrors'

export type ReferralCheck = { state: 'idle' } | { state: 'checking' } | { state: 'ok'; name: string } | { state: 'bad'; error: string }

export async function checkReferralCode(code: string, phone: string): Promise<ReferralCheck> {
  try {
    const q = new URLSearchParams({ code, ...(phone ? { phone } : {}) })
    const res = await fetch(`/api/agent/referral-check?${q}`, { cache: 'no-store' })
    const d = await res.json().catch(() => null) as { ok?: boolean; name?: string; error?: string } | null
    if (d?.ok && d.name) return { state: 'ok', name: d.name }
    return { state: 'bad', error: d?.error ?? 'We couldn’t check the code. Try again.' }
  } catch {
    return { state: 'bad', error: 'We couldn’t check the code. Check the connection and try again.' }
  }
}

export default function ReferralCodeField({ value, check, onChange, onCheck }: {
  value: string; check: ReferralCheck; onChange: (v: string) => void; onCheck: () => void
}) {
  const bad = check.state === 'bad'
  return (
    <div className="ag-tf-wrap">
      <div className="ag-ref-row">
        <div className={`ag-tf ag-ref-tf${bad ? ' is-invalid' : ''}`}>
          <label className="ag-tf-label" htmlFor="refcode">Referral code <span className="ag-ref-opt">Optional</span></label>
          <input id="refcode" className="ag-tf-input" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9}
            value={value} aria-invalid={bad || undefined} aria-describedby={bad ? 'refcode-error' : check.state === 'ok' ? 'refcode-ok' : undefined}
            onChange={e => onChange(e.target.value.toUpperCase())} onBlur={() => { if (value.trim() && check.state === 'idle') onCheck() }} />
        </div>
        <button type="button" className="ui-btn ui-btn--plain ag-ref-check" disabled={!value.trim() || check.state === 'checking'} onClick={onCheck}>
          {check.state === 'checking' ? 'Checking…' : 'Check'}
        </button>
      </div>
      {check.state === 'ok' && <p className="ag-ref-ok" id="refcode-ok" role="status">Referred by {check.name}</p>}
      {bad ? <FieldError id="refcode-error" message={check.error} /> : check.state !== 'ok' && <p className="ag-fineprint">From a customer of yours who sent this person.</p>}
    </div>
  )
}
