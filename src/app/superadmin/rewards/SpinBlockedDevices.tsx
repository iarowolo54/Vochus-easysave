'use client'

// Rewards → Spin & Win → Blocked devices: devices the system stopped for cheating, and unblocking them.
import { useCallback, useEffect, useState } from 'react'
import { SPIN_BLOCK_REASON, type SpinBlockReason } from '@/lib/spin'
import { Empty, LoadError, Modal, Pager, Segmented, TableSkeleton, shortDate } from '../_components/admin-ui'

interface BlockRow {
  id: string; reason: string; details: string; createdAt: string; liftedAt: string | null; liftedBy: string | null
  spins: number; emails: string[]; moreEmails: number
}
type Show = 'active' | 'lifted'

const reasonText = (r: string) => SPIN_BLOCK_REASON[r as SpinBlockReason] ?? r

export default function SpinBlockedDevices({ toast }: { toast: (msg: string, tone?: 'success' | 'error') => void }) {
  const [show, setShow] = useState<Show>('active')
  const [page, setPage] = useState(1)
  const [list, setList] = useState<{ rows: BlockRow[]; total: number; pageSize: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [lifting, setLifting] = useState<BlockRow | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch(`/api/admin/spin/blocks?${new URLSearchParams({ show, page: String(page) })}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setList(await res.json())
    } catch { setFailed(true) }
  }, [show, page])
  useEffect(() => { load() }, [load])

  const lift = async () => {
    if (!lifting) return
    setBusy(true); setErr('')
    try {
      const res = await fetch('/api/admin/spin/blocks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: lifting.id }) })
      const d = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) { setErr(d.error ?? 'That didn’t save. Try again.'); return }
      toast('Device unblocked', 'success'); setLifting(null); load()
    } catch { setErr('We couldn’t reach the server. Try again.') }
    finally { setBusy(false) }
  }

  return (
    <section className="card" aria-labelledby="sw-blocks-h">
      <div className="card-hd"><div>
        <h3 id="sw-blocks-h">Blocked devices</h3>
        <p className="am-card-sub">Devices the system stopped automatically for trying to win more than once. A blocked device can’t spin or hold a prize.</p>
      </div></div>
      <div className="ma-tabs">
        <Segmented<Show> label="Show" value={show} onChange={v => { setShow(v); setPage(1) }} options={[
          { value: 'active', label: 'Blocked' }, { value: 'lifted', label: 'Unblocked' },
        ]} />
      </div>
      {failed && !list ? <LoadError what="the blocked devices" onRetry={load} />
        : !list ? <TableSkeleton rows={3} cols={4} />
        : list.rows.length === 0 ? <Empty icon="locked" title={show === 'active' ? 'No blocked devices' : 'Nothing unblocked yet'}
            text={show === 'active' ? 'Devices that try to cheat show here automatically.' : 'Devices staff unblock show here.'} />
        : (
          <>
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Date</th><th>Why</th><th>Spins and emails</th><th>{show === 'active' ? '' : 'Unblocked'}</th></tr></thead>
                <tbody>
                  {list.rows.map(b => (
                    <tr key={b.id}>
                      <td className="am-muted am-nowrap" data-label="Date">{shortDate(b.createdAt)}</td>
                      <td data-label="Why">{reasonText(b.reason)}<span className="ui-block am-muted">{b.details}</span></td>
                      <td data-label="Spins and emails">
                        {b.spins} {b.spins === 1 ? 'spin' : 'spins'}
                        {b.emails.map(e => <span key={e} className="ui-block am-muted">{e}</span>)}
                        {b.moreEmails > 0 && <span className="ui-block am-muted">and {b.moreEmails} more</span>}
                      </td>
                      <td data-label={show === 'active' ? 'Action' : 'Unblocked'}>
                        {show === 'active'
                          ? <button type="button" className="btn btn-outline btn-sm" onClick={() => { setErr(''); setLifting(b) }}>Unblock</button>
                          : <>{b.liftedAt ? shortDate(b.liftedAt) : ''}{b.liftedBy && <span className="ui-block am-muted">by {b.liftedBy}</span>}</>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} pageSize={list.pageSize} total={list.total} onPage={setPage} />
          </>
        )}

      {lifting && (
        <Modal icon="locked" title="Unblock this device?" error={err || undefined} onClose={() => setLifting(null)} busy={busy}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setLifting(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={lift} disabled={busy}>{busy ? 'Unblocking…' : 'Unblock'}</button>
          </>}>
          <p>It was blocked because: {reasonText(lifting.reason).toLowerCase()}.</p>
          <p className="am-muted" style={{ margin: '10px 0 0' }}>Unblocking gives it one more chance to spin. If it tries to cheat again, it’s blocked again automatically. Prize money is still protected: one prize per email and per bank account.</p>
        </Modal>
      )}
    </section>
  )
}
