'use client'

// Rewards → Spin & Win: on/off, house agent and time to claim; the prize pool; the wheel; every spin.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Wheel from '@/components/spin/Wheel'
import SpinBlockedDevices from './SpinBlockedDevices'
import { blockMinus } from '@/lib/numeric'
import { Icons } from '@/components/ui/icons'
import { chancePercents, expectedPrizePerSpin, MAX_SLICES, MIN_SLICES, type SpinKind } from '@/lib/spin'
import { Empty, Field, LoadError, Modal, Pager, Segmented, TableSkeleton, naira, shortDate, useToast } from '../_components/admin-ui'

interface Settings { enabled: boolean; houseAgentCode: string; holdHours: number }
interface SliceRow { id: string; label: string; kind: SpinKind; amount: number; chance: number; color: string }
interface Data {
  settings: Settings; houseAgent: { name: string; status: string } | null
  wheel: SliceRow[]; wheelSaved: boolean
  pool: { free: number; held: number; paidOut: number }; open: boolean
  totals: { plays: number; won: number; held: number; claimed: number; expired: number }
}
interface PlayRow {
  id: string; label: string; kind: string; amount: number; status: string; email: string | null
  heldUntil: string | null; claimedAt: string | null; createdAt: string
  customer: { customerId: string; firstName: string; lastName: string } | null
}
type Filter = 'all' | 'Held' | 'Claimed' | 'Expired' | 'Won' | 'Lost'
type EditSlice = { key: number; label: string; kind: SpinKind; amount: string; chance: string; color: string }

const digits = (s: string) => s.replace(/[^\d]/g, '')
const KIND_LABEL: Record<SpinKind, string> = { prize: 'Prize', none: 'No prize', again: 'Try again' }
const STATUS: Record<string, { text: string; cls: string }> = {
  Lost: { text: 'No prize', cls: 'bdg-grey' }, Again: { text: 'Spinning again', cls: 'bdg-grey' }, Won: { text: 'Won, no email', cls: 'bdg-a' },
  Held: { text: 'Held', cls: 'bdg-a' }, Claimed: { text: 'Claimed', cls: 'bdg-g' }, Expired: { text: 'Ran out', cls: 'bdg-grey' },
}
let keySeq = 1

export default function SpinAndWin() {
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [toastNode, toast] = useToast()

  const [setForm, setSetForm] = useState<{ enabled: boolean; houseAgentCode: string; holdHours: string } | null>(null)
  const [setErr, setSetErr] = useState('')
  const [pool, setPool] = useState<{ dir: 'add' | 'take'; amount: string; note: string } | null>(null)
  const [poolErr, setPoolErr] = useState('')
  const [wheel, setWheel] = useState<EditSlice[] | null>(null)
  const [wheelErr, setWheelErr] = useState('')
  const [busy, setBusy] = useState(false)

  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(1)
  const [plays, setPlays] = useState<{ rows: PlayRow[]; total: number; pageSize: number } | null>(null)
  const [playsFailed, setPlaysFailed] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch('/api/admin/spin', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setData(await res.json() as Data)
    } catch { setFailed(true) }
  }, [])
  const loadPlays = useCallback(async () => {
    setPlaysFailed(false)
    try {
      const q = new URLSearchParams({ page: String(page) })
      if (filter !== 'all') q.set('status', filter)
      const res = await fetch(`/api/admin/spin/plays?${q}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setPlays(await res.json())
    } catch { setPlaysFailed(true) }
  }, [filter, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { loadPlays() }, [loadPlays])

  const send = async (url: string, method: string, body: unknown, onErr: (e: string) => void, ok: string) => {
    setBusy(true); onErr('')
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) { onErr(d.error ?? 'That didn’t save. Try again.'); return false }
      toast(ok, 'success'); load(); loadPlays()
      return true
    } catch { onErr('We couldn’t reach the server. Check the connection and try again.'); return false }
    finally { setBusy(false) }
  }

  const saveSettings = async () => {
    if (!setForm) return
    const done = await send('/api/admin/spin', 'PUT', { enabled: setForm.enabled, houseAgentCode: setForm.houseAgentCode, holdHours: Number(setForm.holdHours) }, setSetErr, 'Spin & Win settings saved.')
    if (done) setSetForm(null)
  }
  const savePool = async () => {
    if (!pool) return
    const amt = Number(pool.amount)
    if (!amt) { setPoolErr('Enter an amount.'); return }
    const done = await send('/api/admin/spin/pool', 'POST', { delta: pool.dir === 'add' ? amt : -amt, note: pool.note }, setPoolErr, pool.dir === 'add' ? 'Added to the pool.' : 'Taken out of the pool.')
    if (done) setPool(null)
  }
  const saveWheel = async () => {
    if (!wheel) return
    const slices = wheel.map(w => ({ label: w.label.trim(), kind: w.kind, amount: w.kind === 'prize' ? Number(w.amount) : 0, chance: Number(w.chance), color: w.color }))
    const done = await send('/api/admin/spin/wheel', 'PUT', { slices }, setWheelErr, 'Wheel saved.')
    if (done) setWheel(null)
  }

  const openWheel = () => {
    if (!data) return
    setWheelErr('')
    setWheel(data.wheel.map(s => ({ key: keySeq++, label: s.label, kind: s.kind, amount: s.kind === 'prize' ? String(s.amount) : '', chance: String(s.chance), color: s.color })))
  }
  const editRow = (i: number, patch: Partial<EditSlice>) => setWheel(w => w && w.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const moveRow = (i: number, d: -1 | 1) => setWheel(w => {
    if (!w || i + d < 0 || i + d >= w.length) return w
    const n = [...w]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n
  })

  const preview = useMemo(() => (wheel ?? []).map(w => ({ id: String(w.key), label: w.label.trim() || '…', color: w.color })), [wheel])
  const editPct = useMemo(() => chancePercents((wheel ?? []).map(w => ({ chance: Number(w.chance) || 0 }))), [wheel])
  const editCost = useMemo(() => expectedPrizePerSpin((wheel ?? []).map(w => ({ kind: w.kind, amount: Number(w.amount) || 0, chance: Number(w.chance) || 0 }))), [wheel])

  if (failed && !data) return <section className="card"><LoadError what="Spin & Win" onRetry={load} /></section>

  const s = data?.settings
  const livePct = data ? chancePercents(data.wheel) : []
  const cost = data ? expectedPrizePerSpin(data.wheel) : 0
  const spinUrl = typeof window !== 'undefined' ? `${window.location.origin}/spin` : '/spin'

  return (
    <>
      <section className="card am-section" aria-labelledby="sw-set-h">
        <div className="card-hd">
          <div>
            <h3 id="sw-set-h">Settings</h3>
            <p className="am-card-sub">A public wheel for people new to Vochus at <span className="ag-mono">{spinUrl}</span>. A winner holds their prize with their email, signs up online without a plan, and can send it to their bank straight away (Bonus withdrawals).</p>
          </div>
          <button type="button" className="btn btn-sm btn-outline" disabled={!s}
            onClick={() => { if (s) { setSetErr(''); setSetForm({ enabled: s.enabled, houseAgentCode: s.houseAgentCode, holdHours: String(s.holdHours) }) } }}>Edit</button>
        </div>
        {!data || !s ? <TableSkeleton rows={2} cols={3} /> : (
          <dl className="ma-facts">
            <div><dt>Status</dt><dd><span className={`bdg ${s.enabled ? (data.open ? 'bdg-g' : 'bdg-a') : 'bdg-grey'}`}>{!s.enabled ? 'Off' : data.open ? 'On' : 'On, but closed: no prize fits the pool'}</span></dd></div>
            <div><dt>Winners join</dt><dd>{s.houseAgentCode}{data.houseAgent ? ` · ${data.houseAgent.name}` : ' · not found'}{data.houseAgent && data.houseAgent.status !== 'Active' ? ' (not active)' : ''}</dd></div>
            <div><dt>Time to claim</dt><dd>{s.holdHours} hours</dd></div>
            <div><dt>Spins</dt><dd>{data.totals.plays.toLocaleString('en-NG')} · {data.totals.won.toLocaleString('en-NG')} won · {data.totals.claimed.toLocaleString('en-NG')} claimed · {data.totals.expired.toLocaleString('en-NG')} ran out</dd></div>
          </dl>
        )}
      </section>

      <section className="card am-section" aria-labelledby="sw-pool-h">
        <div className="card-hd">
          <div>
            <h3 id="sw-pool-h">Prize pool</h3>
            <p className="am-card-sub">Prizes come out of the pool when a winner gives their email, and go back if not claimed in time. A prize bigger than what’s free can’t be won.</p>
          </div>
          <div className="am-row-actions">
            <button type="button" className="btn btn-sm btn-outline" disabled={!data} onClick={() => { setPoolErr(''); setPool({ dir: 'take', amount: '', note: '' }) }}>Take out</button>
            <button type="button" className="btn btn-sm btn-green" disabled={!data} onClick={() => { setPoolErr(''); setPool({ dir: 'add', amount: '', note: '' }) }}>Add to pool</button>
          </div>
        </div>
        {!data ? <TableSkeleton rows={1} cols={3} /> : (
          <dl className="ma-facts">
            <div><dt>Free to win</dt><dd className="am-strong">{naira(data.pool.free)}</dd></div>
            <div><dt>Held for winners</dt><dd>{naira(data.pool.held)} · {data.totals.held} {data.totals.held === 1 ? 'prize' : 'prizes'}</dd></div>
            <div><dt>Paid to new customers</dt><dd>{naira(data.pool.paidOut)}</dd></div>
          </dl>
        )}
      </section>

      <section className="card am-section" aria-labelledby="sw-wheel-h">
        <div className="card-hd">
          <div>
            <h3 id="sw-wheel-h">Wheel</h3>
            <p className="am-card-sub">{data && !data.wheelSaved ? 'Not saved yet: this is the client’s demo wheel with suggested chances. Edit and save it before turning Spin & Win on.' : `Each spin pays about ${naira(cost)} on average if every win is claimed.`}</p>
          </div>
          <button type="button" className="btn btn-sm btn-outline" onClick={openWheel} disabled={!data}>Edit wheel</button>
        </div>
        {!data ? <TableSkeleton rows={4} cols={3} /> : (
          <div className="sw-admin-grid">
            <Wheel slices={data.wheel} size={260} />
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Slice</th><th>Result</th><th className="num">Chance</th></tr></thead>
                <tbody>
                  {data.wheel.map((w, i) => (
                    <tr key={w.id}>
                      <td data-label="Slice"><span className="sw-swatch" style={{ background: w.color }} aria-hidden="true" /> {w.label}</td>
                      <td data-label="Result">{w.kind === 'prize' ? naira(w.amount) : KIND_LABEL[w.kind]}</td>
                      <td className="num" data-label="Chance">{livePct[i]}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="sw-plays-h">
        <div className="card-hd"><div><h3 id="sw-plays-h">Spins</h3><p className="am-card-sub">Every spin, newest first.</p></div></div>
        <div className="ma-tabs">
          <Segmented<Filter> label="Show" value={filter} onChange={v => { setFilter(v); setPage(1) }} options={[
            { value: 'all', label: 'All' }, { value: 'Held', label: 'Held' }, { value: 'Claimed', label: 'Claimed' },
            { value: 'Expired', label: 'Ran out' }, { value: 'Won', label: 'No email' }, { value: 'Lost', label: 'No prize' },
          ]} />
        </div>
        {playsFailed && !plays ? <LoadError what="the spins" onRetry={loadPlays} />
          : !plays ? <TableSkeleton rows={4} cols={5} />
          : plays.rows.length === 0 ? <Empty icon="gift" title="No spins yet" text="Spins show here once people play the wheel." />
          : (
            <>
              <div className="tbl-wrap tbl-stack">
                <table>
                  <thead><tr><th>Date</th><th>Result</th><th>Status</th><th>Email</th><th>Customer</th></tr></thead>
                  <tbody>
                    {plays.rows.map(p => (
                      <tr key={p.id}>
                        <td className="am-muted am-nowrap" data-label="Date">{shortDate(p.createdAt)}</td>
                        <td data-label="Result">{p.kind === 'prize' ? naira(p.amount) : p.label}</td>
                        <td data-label="Status"><span className={`bdg ${STATUS[p.status]?.cls ?? 'bdg-grey'}`}>{STATUS[p.status]?.text ?? p.status}</span>
                          {p.status === 'Held' && p.heldUntil && <span className="ui-block am-muted">until {shortDate(p.heldUntil)}</span>}</td>
                        <td data-label="Email">{p.email ?? <span className="am-muted">—</span>}</td>
                        <td data-label="Customer">{p.customer ? <>{p.customer.firstName} {p.customer.lastName}<span className="ui-block am-muted">{p.customer.customerId}</span></> : <span className="am-muted">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} pageSize={plays.pageSize} total={plays.total} onPage={setPage} />
            </>
          )}
      </section>
      <SpinBlockedDevices toast={toast} />
      {failed && data && <p className="a-alert a-alert-a am-refresh-err" role="status">We couldn’t refresh Spin &amp; Win. <button type="button" className="card-link" onClick={load}>Try again</button></p>}

      {setForm && (
        <Modal icon="gift" title="Spin & Win settings" error={setErr || undefined} onClose={() => setSetForm(null)} busy={busy}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setSetForm(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={saveSettings} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </>}>
          <form onSubmit={e => { e.preventDefault(); saveSettings() }} noValidate>
            <label className="cs-check ma-on">
              <input type="checkbox" checked={setForm.enabled} onChange={e => setSetForm({ ...setForm, enabled: e.target.checked })} />
              <span>Spin &amp; Win is on</span>
            </label>
            <Field id="sw-agent" label="Winners join this agent" hint="Agent ID, like AGT-00005. Must be an active agent.">
              <input id="sw-agent" className="a-input" value={setForm.houseAgentCode} autoCapitalize="characters"
                onChange={e => setSetForm({ ...setForm, houseAgentCode: e.target.value.toUpperCase().slice(0, 9) })} />
            </Field>
            <Field id="sw-hours" label="Time to claim (hours)" hint="How long a prize is held after the winner gives their email. 1 to 168.">
              <input id="sw-hours" className="a-input" inputMode="numeric" value={setForm.holdHours} onKeyDown={blockMinus}
                onChange={e => setSetForm({ ...setForm, holdHours: digits(e.target.value).slice(0, 3) })} />
            </Field>
          </form>
        </Modal>
      )}

      {pool && (
        <Modal icon="wallet" title={pool.dir === 'add' ? 'Add to the prize pool' : 'Take out of the prize pool'}
          sub={data ? `Free to win now: ${naira(data.pool.free)}` : undefined} error={poolErr || undefined} onClose={() => setPool(null)} busy={busy}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setPool(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={savePool} disabled={busy || !pool.amount || !pool.note.trim()}>{busy ? 'Saving…' : pool.dir === 'add' ? 'Add' : 'Take out'}</button>
          </>}>
          <form onSubmit={e => { e.preventDefault(); savePool() }} noValidate>
            <Field id="sw-amt" label="Amount" hint="Whole naira.">
              <input id="sw-amt" className="a-input" inputMode="numeric" value={pool.amount} onKeyDown={blockMinus}
                onChange={e => setPool({ ...pool, amount: digits(e.target.value).slice(0, 9) })} />
            </Field>
            <Field id="sw-note" label="Note" hint={pool.dir === 'add' ? 'Where the money comes from, e.g. “December marketing budget”.' : 'Why it’s being taken out.'}>
              <input id="sw-note" className="a-input" value={pool.note} maxLength={200} onChange={e => setPool({ ...pool, note: e.target.value })} />
            </Field>
          </form>
        </Modal>
      )}

      {wheel && (
        <Modal icon="gift" size="lg" title="Edit the wheel" error={wheelErr || undefined} onClose={() => setWheel(null)} busy={busy}
          sub={`${MIN_SLICES} to ${MAX_SLICES} slices. A slice’s chance is its number out of the total. Each spin pays about ${naira(editCost)} on average if every win is claimed. Prizes already won don’t change.`}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setWheel(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-green" onClick={saveWheel} disabled={busy}>{busy ? 'Saving…' : 'Save wheel'}</button>
          </>}>
          <div className="sw-admin-preview"><Wheel slices={preview} size={220} /></div>
          <ol className="sw-edit-list">
            {wheel.map((w, i) => (
              <li key={w.key} className="sw-edit-row">
                <div className="sw-edit-top">
                  <span className="sw-edit-n">{i + 1}</span>
                  <input aria-label={`Slice ${i + 1} text`} className="a-input" value={w.label} maxLength={18} placeholder="Text on the wheel"
                    onChange={e => editRow(i, { label: e.target.value })} />
                  <input aria-label={`Slice ${i + 1} colour`} type="color" className="sw-color" value={w.color} onChange={e => editRow(i, { color: e.target.value })} />
                </div>
                <div className="sw-edit-bottom">
                  <label className="sw-mini"><span>Result</span>
                    <select aria-label={`Slice ${i + 1} result`} className="a-input" value={w.kind} onChange={e => editRow(i, { kind: e.target.value as SpinKind })}>
                      <option value="prize">Prize</option><option value="none">No prize</option><option value="again">Try again</option>
                    </select>
                  </label>
                  {w.kind === 'prize' && (
                    <label className="sw-mini"><span>Prize (₦)</span>
                      <input aria-label={`Slice ${i + 1} prize in naira`} className="a-input" inputMode="numeric" value={w.amount} onKeyDown={blockMinus}
                        onChange={e => editRow(i, { amount: digits(e.target.value).slice(0, 6) })} />
                    </label>
                  )}
                  <label className="sw-mini"><span>Chance · {editPct[i]}%</span>
                    <input aria-label={`Slice ${i + 1} chance`} className="a-input" inputMode="numeric" value={w.chance} onKeyDown={blockMinus}
                      onChange={e => editRow(i, { chance: digits(e.target.value).slice(0, 4) })} />
                  </label>
                  <span className="sw-edit-acts">
                    <button type="button" className="btn btn-sm btn-outline" aria-label={`Move slice ${i + 1} up`} disabled={i === 0} onClick={() => moveRow(i, -1)}><span aria-hidden="true">↑</span></button>
                    <button type="button" className="btn btn-sm btn-outline" aria-label={`Move slice ${i + 1} down`} disabled={i === wheel.length - 1} onClick={() => moveRow(i, 1)}><span aria-hidden="true">↓</span></button>
                    <button type="button" className="btn btn-sm btn-outline" aria-label={`Remove slice ${i + 1}`} disabled={wheel.length <= MIN_SLICES}
                      onClick={() => setWheel(ws => ws && ws.filter((_, j) => j !== i))}><Icons.close size={16} aria-hidden="true" /></button>
                  </span>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="btn btn-sm btn-outline" disabled={wheel.length >= MAX_SLICES}
            onClick={() => setWheel(ws => ws && [...ws, { key: keySeq++, label: '', kind: 'none', amount: '', chance: '10', color: '#34435e' }])}>
            <Icons.add size={16} aria-hidden="true" /> Add a slice
          </button>
        </Modal>
      )}
      {toastNode}
    </>
  )
}
