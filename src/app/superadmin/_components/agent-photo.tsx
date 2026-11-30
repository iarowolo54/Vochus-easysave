'use client'
// The agent's own photo on the super admin's agent page: ask them for a new one, then approve or reject what they send
// (src/lib/agent-photo-request.ts). The current photo stays until a new one is approved.
import { useCallback, useEffect, useState } from 'react'
import { Field, Modal, shortDate } from './admin-ui'

export interface AgentPhotoInfo {
  photoUrl: string | null
  canManage: boolean
  request: {
    status: 'Requested' | 'Pending' | 'Rejected'; reason: string; rejectReason: string | null
    askedAt: string; askedBy: string; submittedAt: string | null; photoUrl: string | null
  } | null
}

export function useAgentPhoto(agentDbId: string | undefined) {
  const [info, setInfo] = useState<AgentPhotoInfo | null>(null)
  const reload = useCallback(async () => {
    if (!agentDbId) return
    try {
      const res = await fetch(`/api/admin/agents/${agentDbId}/photo`, { cache: 'no-store' })
      if (res.ok) setInfo(await res.json())
    } catch { /* the page still works without the photo */ }
  }, [agentDbId])
  useEffect(() => { reload() }, [reload])
  return { info, reload }
}

async function post(agentDbId: string, body: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch(`/api/admin/agents/${agentDbId}/photo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const d: { ok?: boolean; error?: string } = await res.json().catch(() => ({}))
    return res.ok && d.ok ? null : d.error ?? 'That didn’t work. Try again.'
  } catch {
    return 'No connection. Check your internet and try again.'
  }
}

export function AskAgentPhotoModal({ agentDbId, name, onClose, onSent }: { agentDbId: string; name: string; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send() {
    setBusy(true); setError('')
    const e = await post(agentDbId, { action: 'ask', reason })
    setBusy(false)
    if (e) setError(e); else onSent()
  }
  return (
    <Modal title={`Ask ${name} for a new photo`} sub="They’ll be asked to take a new photo of themselves in the app. Their current photo stays until you approve the new one." icon="camera" busy={busy} error={error} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-green" disabled={busy || reason.trim().length < 3} aria-busy={busy} onClick={send}>{busy ? 'Sending…' : 'Ask agent'}</button>
      </>}>
      <Field id="aap-reason" label="Why is a new photo needed?" hint="The agent sees this.">
        <textarea className="a-input" id="aap-reason" rows={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
      </Field>
    </Modal>
  )
}

/** Shown only while a request is open. */
export function AgentPhotoPanel({ agentDbId, name, info, onChanged }: { agentDbId: string; name: string; info: AgentPhotoInfo; onChanged: (msg: string) => void }) {
  const [mode, setMode] = useState<null | 'reject' | 'cancel'>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const r = info.request
  if (!r) return null
  const newPhoto = r.status === 'Pending' ? r.photoUrl : null
  const pending = !!newPhoto

  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true); setError('')
    const e = await post(agentDbId, body)
    setBusy(false)
    if (e) { setError(e); return }
    setMode(null); setReason('')
    onChanged(done)
  }

  return (
    <section className="card" aria-label="New photo">
      <div className="card-hd">
        <h3>{pending ? 'New photo to check' : r.status === 'Rejected' ? 'New photo rejected, waiting for another' : 'New photo asked for'}</h3>
        {info.canManage && !pending && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setError(''); setMode('cancel') }}>Stop asking</button>
        )}
      </div>
      <p className="ap-note">Asked by {r.askedBy} on {shortDate(r.askedAt)}: {r.reason}</p>
      {r.status === 'Rejected' && r.rejectReason && <p className="ap-note">Last photo rejected: {r.rejectReason}</p>}
      {!pending && <p className="ap-note">Waiting for {name} to send a photo.</p>}
      {newPhoto && (
        <>
          <div className="ap-compare">
            <figure>
              <a href={newPhoto} target="_blank" rel="noreferrer" aria-label="Open the new photo full size"><img src={newPhoto} alt={`New photo of ${name}`} /></a>
              <figcaption className="td-sub">New photo{r.submittedAt ? ` · ${shortDate(r.submittedAt)}` : ''}</figcaption>
            </figure>
            <figure>
              {info.photoUrl ? <img src={info.photoUrl} alt={`Current photo of ${name}`} /> : <p className="cm-muted">No photo yet</p>}
              <figcaption className="td-sub">Current photo</figcaption>
            </figure>
          </div>
          {info.canManage && (
            <div className="ap-actions">
                <button type="button" className="btn btn-outline" disabled={busy} onClick={() => { setError(''); setMode('reject') }}>Reject</button>
                <button type="button" className="btn btn-primary" disabled={busy} aria-busy={busy}
                  onClick={() => act({ action: 'approve', seenSubmittedAt: r.submittedAt }, 'New photo approved')}>{busy ? 'Saving…' : 'Approve'}</button>
            </div>
          )}
          {error && !mode && <p className="a-inline-error" role="alert">{error}</p>}
        </>
      )}

      {mode === 'reject' && (
        <Modal title="Reject the new photo?" sub={`${name} will be asked to take another. Their current photo stays.`} icon="camera" busy={busy} error={error} onClose={() => setMode(null)}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setMode(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={busy || reason.trim().length < 3} aria-busy={busy}
              onClick={() => act({ action: 'reject', reason, seenSubmittedAt: r.submittedAt }, 'Photo rejected. The agent will take another.')}>{busy ? 'Saving…' : 'Reject'}</button>
          </>}>
          <Field id="aap-reject" label="What’s wrong with it?" hint="The agent sees this.">
            <textarea className="a-input" id="aap-reject" rows={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
      {mode === 'cancel' && (
        <Modal title="Stop asking for a new photo?" sub={`${name} won’t be asked any more. Their current photo stays.`} icon="camera" busy={busy} error={error} onClose={() => setMode(null)}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setMode(null)} disabled={busy}>Keep asking</button>
            <button type="button" className="btn btn-danger" disabled={busy} aria-busy={busy} onClick={() => act({ action: 'cancel' }, 'Stopped asking for a new photo')}>{busy ? 'Saving…' : 'Stop asking'}</button>
          </>}>
          <></>
        </Modal>
      )}
    </section>
  )
}
