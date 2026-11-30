'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import BottomSheet from '@/components/ui/BottomSheet'
import CameraCapture from '@/components/ui/CameraCapture'
import { Icons } from '@/components/ui/icons'
import { takePopupSlot } from '@/lib/popup-slot'

// The office asked the agent for a new photo of themselves (src/lib/agent-photo-request.ts). A live selfie, checked by
// the office before it replaces their photo. Nothing is blocked while it's open.

export type OwnPhotoAskState = { state: 'asked' | 'pending' | 'rejected' | null; reason: string | null; rejectReason: string | null }
const DISMISSED = 'vochus.ownPhotoAskClosed'

export function useOwnPhotoAsk() {
  const [data, setData] = useState<OwnPhotoAskState | null>(null)
  const load = useCallback(() => {
    let alive = true
    fetch('/api/agent/photo-request', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: OwnPhotoAskState | null) => { if (alive && d) setData(d) })
      .catch(() => {})
    return () => { alive = false }
  }, [])
  useEffect(() => load(), [load])
  const markSent = useCallback(() => setData(d => d && { ...d, state: 'pending', rejectReason: null }), [])
  return { data, markSent }
}

/** What the office said, worded for the agent. */
function AskText({ data }: { data: OwnPhotoAskState }) {
  if (data.state === 'pending') return <p className="photo-remind-text">The office is checking your new photo. You’ll get a notice when it’s approved.</p>
  return (
    <>
      <p className="photo-remind-text">{data.state === 'rejected' ? 'Your new photo was rejected: ' : 'The office needs a new photo of you: '}<strong>{data.state === 'rejected' ? data.rejectReason : data.reason}</strong></p>
      <p className="photo-remind-text">Use a plain background, good light and no hat or sunglasses.</p>
    </>
  )
}

/** Take the selfie and send it for checking. */
export function OwnPhotoSheet({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: () => void }) {
  const [shot, setShot] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  useEffect(() => { if (open) { setShot(null); setError(''); setSent(false) } }, [open])

  async function send() {
    if (!shot) return
    setSaving(true); setError('')
    try {
      const res = await fetch('/api/agent/photo-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photoUrl: shot }) })
      const d: { ok?: boolean; error?: string } = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) { setError(d.error ?? 'The photo wasn’t sent. Try again.'); return }
      setSent(true); onSent()
    } catch {
      setError('No connection. Check your internet and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <BottomSheet open={open} onClose={() => { if (!saving) onClose() }} title="New photo of you">
      {/* Mounted only while open, so closing the sheet always turns the camera off. */}
      {open && sent && (
        <div className="ag-center">
          <p className="ui-row-title"><Icons.check size={18} aria-hidden="true" /> Sent for checking</p>
          <p className="ui-row-sub">The office will check it. Your photo changes once it’s approved.</p>
          <button type="button" className="ui-btn ui-btn--primary ui-btn--block ui-gap-top" onClick={onClose}>Done</button>
        </div>
      )}
      {open && !sent && (
        <>
          <CameraCapture value={shot} onChange={s => { setShot(s); setError('') }} facing="user" subject="your" />
          {error && <p className="ui-field-error ag-center" role="alert"><Icons.error size={16} aria-hidden="true" /> {error}</p>}
          {shot && (
            <button type="button" className="ui-btn ui-btn--primary ui-btn--block ui-gap-top" onClick={send} disabled={saving} aria-busy={saving}>
              {saving ? <><span className="ui-spinner ui-spinner--sm" aria-hidden="true" /> Sending…</> : 'Send for checking'}
            </button>
          )}
        </>
      )}
    </BottomSheet>
  )
}

/** Settings → Profile: where the ask stands, with Take photo. Nothing when nothing is asked. */
export function OwnPhotoBanner() {
  const { data, markSent } = useOwnPhotoAsk()
  const [taking, setTaking] = useState(false)
  if (!data?.state) return null
  const tone = data.state === 'pending' ? 'yellow' : 'red'
  return (
    <>
      <div className={`photo-remind photo-remind--${tone}`} role="status">
        <Icons.camera size={20} aria-hidden="true" />
        <div className="photo-remind-body">
          <p className="photo-remind-title">{data.state === 'pending' ? 'New photo being checked' : 'Take a new photo of yourself'}</p>
          <AskText data={data} />
          {data.state !== 'pending' && (
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm photo-remind-btn" onClick={() => setTaking(true)}>
              <Icons.camera size={16} aria-hidden="true" /> Take photo
            </button>
          )}
        </div>
      </div>
      <OwnPhotoSheet open={taking} onClose={() => setTaking(false)} onSent={markSent} />
    </>
  )
}

/** Once per app open while the office is waiting on the agent's photo. It can always be closed. */
export function OwnPhotoPopup() {
  const { data, markSent } = useOwnPhotoAsk()
  const [open, setOpen] = useState(false)
  const [taking, setTaking] = useState(false)
  const release = useRef<(() => void) | null>(null)
  useEffect(() => () => { release.current?.() }, [])
  const needed = data?.state === 'asked' || data?.state === 'rejected'

  useEffect(() => {
    if (!needed) return
    try { if (sessionStorage.getItem(DISMISSED) === '1') return } catch { /* storage blocked: show it */ }
    let alive = true
    takePopupSlot().then(r => { if (!alive) { r(); return } release.current = r; setOpen(true) })
    return () => { alive = false }
  }, [needed])

  function close() {
    setOpen(false)
    release.current?.(); release.current = null
    try { sessionStorage.setItem(DISMISSED, '1') } catch { /* shows again next page load */ }
  }

  if (!data) return null
  return (
    <>
      <BottomSheet open={open && !taking} onClose={close} title={data.state === 'rejected' ? 'Your new photo was rejected' : 'New photo needed'}>
        <div className="photo-remind-sheet photo-remind--red">
          <AskText data={data} />
          <button type="button" className="ui-btn ui-btn--primary ui-btn--block ui-gap-top" onClick={() => setTaking(true)}>
            <Icons.camera size={16} aria-hidden="true" /> Take photo
          </button>
          <button type="button" className="ui-btn ui-btn--plain ui-btn--block ui-gap-top" onClick={close}>Later</button>
        </div>
      </BottomSheet>
      <OwnPhotoSheet open={taking} onClose={() => { setTaking(false); close() }} onSent={markSent} />
    </>
  )
}
