'use client'

import Link from 'next/link'
import { countryName, livesAbroad, matchesWhere, type WhereFilter } from '@/lib/residence'
import { AbroadTag } from '../_components/abroad-tag'
import { isFlexible } from '@/lib/flexible-savings'

import { useState, useEffect, useCallback, type ReactNode } from 'react'
import {
  Avatar, ConfirmModal, Empty, Field, LoadError, Modal, PageHeader, Pager, SearchField, Segmented,
  TableSkeleton, dateTime, naira, nairaKobo, shortDate, useDebounced, useToast,
} from '../_components/admin-ui'
import { ClearSignInLockModal, SendResetCodeModal } from '../_components/send-reset-code'
import { EditProfileModal } from '../_components/edit-profile-modal'

interface Customer {
  id: string
  /** True while the account is locked to one phone. */
  deviceBound?: boolean
  customerId: string
  name: string
  phone: string
  email: string | null
  address: string
  status: string
  agentName: string
  agentId: string
  totalBalance: number
  activePlans: number
  createdAt: string
  photoUrl?: string | null
  // Newer profile fields. The list API may not send them yet; older customers have null.
  gender?: string | null
  state?: string | null
  lga?: string | null
  country?: string | null
  city?: string | null
  /** Offline = agent-created cash saver; online = self-registered. Missing until the API sends it. */
  type?: CustomerType
  lastPaidAt?: string | null
  /** Registration fee still owed from savings; 0 once paid or when the agent paid it. */
  registrationFeeOwed?: number
}

type Filter = 'all' | 'active' | 'locked' | 'fee'
type CustomerType = 'offline' | 'online'
type TypeFilter = 'all' | CustomerType

const OVERDUE_DAYS = 3

/** Still paying the registration fee out of their savings. */
const owesFee = (c: Customer) => (c.registrationFeeOwed ?? 0) > 0

/** Whole calendar days since the last saving; null if never paid. */
function daysSince(iso: string | null | undefined) {
  if (!iso) return null
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((start(new Date()) - start(new Date(iso))) / 86400000)
}

function lastPaidText(iso: string | null | undefined) {
  const d = daysSince(iso)
  if (d === null) return 'Never'
  if (d <= 0) return 'Today'
  if (d === 1) return 'Yesterday'
  return `${d} days ago`
}

/** A cash saver with a running plan who hasn't paid the agent in a while. */
const isOverdue = (c: Customer) => {
  const d = daysSince(c.lastPaidAt)
  return c.type === 'offline' && c.activePlans > 0 && (d === null || d >= OVERDUE_DAYS)
}

function TypeBadge({ type }: { type: CustomerType }) {
  return type === 'offline'
    ? <span className="bdg bdg-a">Cash saver</span>
    : <span className="bdg bdg-b">Online</span>
}

interface PlanTxn { id: string; ref: string; type: string; amount: number; method: string | null; status: string; note: string | null; feeTaken: number; createdAt: string }
interface PlanFull {
  id: string; goal: string; dailyAmount: number; periodDays: number; cadence: string; source: string
  startDate: string; maturityDate: string; balance: number; status: string; interestAccrued: number
  transactions: PlanTxn[]
}
interface CustomerFull {
  dob: string | null; nokName: string; nokRelation: string; nokPhone: string; emailVerified: boolean
  plans: PlanFull[]; otherTransactions: PlanTxn[]; transactionsHidden?: boolean
  referral?: { code: string | null; referredBy: string | null; referralDropped: string | null; referredCount: number; bonusBalance: number }
}

const txnLabel = (t: string) => t.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())

function TxnList({ txns }: { txns: PlanTxn[] }) {
  return (
    <div className="tbl-wrap tbl-stack">
      <table>
        <thead><tr><th>Reference</th><th>Type</th><th className="num">Amount</th><th>Method</th><th>Date</th></tr></thead>
        <tbody>
          {txns.map(t => (
            <tr key={t.id}>
              <td><span className="cm-ref">{t.ref}</span></td>
              <td data-label="Type">{txnLabel(t.type)}{t.status !== 'Done' && <> · <span className="cm-sub2">{t.status}</span></>}</td>
              <td className="num cm-strong" data-label="Amount">{t.amount > 0 ? nairaKobo(t.amount) : '—'}</td>
              <td data-label="Method" className="cm-sub2">{t.method ?? '—'}</td>
              <td data-label="Date" className="cm-nowrap cm-sub2">{dateTime(t.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const PAGE_SIZE = 20

async function errorOf(res: Response, fallback: string) {
  const d = await res.json().catch(() => ({})) as { error?: string }
  return d.error ?? fallback
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'Active') return <span className="bdg bdg-g">Active</span>
  if (status === 'Locked') return <span className="bdg bdg-r">Locked</span>
  return <span className="bdg bdg-grey">{status}</span>
}

function DlRow({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>
}

const orNotRecorded = (v: string | null | undefined) => v ? v : <span className="cm-not-recorded">Not recorded</span>
const orDash = (v: string | null | undefined) => v ? v : <span className="cm-not-recorded">—</span>

export default function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [filter, setFilter] = useState<Filter>('all')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [where, setWhere] = useState<WhereFilter>('all')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [toastNode, toast] = useToast()
  const [detail, setDetail] = useState<Customer | null>(null)
  const [full, setFull] = useState<CustomerFull | null>(null)
  const [fullState, setFullState] = useState<'loading' | 'failed' | 'ready'>('loading')

  // Lock / unlock confirmation
  const [lockTarget, setLockTarget] = useState<Customer | null>(null)
  const [sendCodeFor, setSendCodeFor] = useState<Customer | null>(null)
  const [editFor, setEditFor] = useState<Customer | null>(null)
  const [askPhotoFor, setAskPhotoFor] = useState<Customer | null>(null)
  const [clearLockFor, setClearLockFor] = useState<Customer | null>(null)
  const [resetDeviceFor, setResetDeviceFor] = useState<Customer | null>(null)
  const [resetBusy, setResetBusy] = useState(false)
  const [resetError, setResetError] = useState('')
  const [lockBusy, setLockBusy] = useState(false)
  const [lockError, setLockError] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setFailed(false)
    try {
      const res = await fetch(`/api/admin/customers${q ? `?search=${encodeURIComponent(q)}` : ''}`)
      if (!res.ok) throw new Error()
      const d = await res.json() as { customers?: Customer[] }
      setCustomers(d.customers ?? [])
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [q])

  useEffect(() => { load() }, [load])

  // Plans and their transactions load when a customer is opened, not with the list.
  const detailId = detail?.id
  useEffect(() => {
    setFull(null)
    if (!detailId) return
    let live = true
    setFullState('loading')
    fetch(`/api/admin/customers/${detailId}`)
      .then(r => { if (!r.ok) throw new Error(); return r.json() as Promise<CustomerFull> })
      .then(d => { if (live) { setFull(d); setFullState('ready') } })
      .catch(() => { if (live) setFullState('failed') })
    return () => { live = false }
  }, [detailId])
  useEffect(() => { setPage(1) }, [q, filter, typeFilter, where])

  function askLock(c: Customer) {
    setLockError(''); setLockTarget(c)
  }

  async function resetDevice() {
    const c = resetDeviceFor
    if (!c) return
    setResetBusy(true); setResetError('')
    try {
      const res = await fetch(`/api/admin/customers/${c.id}/reset-device`, { method: 'POST' })
      if (!res.ok) { setResetError(await errorOf(res, 'The device wasn’t reset. Try again.')); return }
      setCustomers(prev => prev.map(x => x.id === c.id ? { ...x, deviceBound: false } : x))
      toast(`${c.name} can now sign in on a new phone`, 'success')
      setResetDeviceFor(null)
    } catch {
      setResetError('No connection. Check your internet and try again.')
    } finally {
      setResetBusy(false)
    }
  }

  async function toggleLock() {
    const c = lockTarget
    if (!c) return
    const next = c.status === 'Active' ? 'Locked' : 'Active'
    setLockBusy(true); setLockError('')
    try {
      const res = await fetch(`/api/admin/customers/${c.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next }),
      })
      if (!res.ok) { setLockError(await errorOf(res, 'The account wasn’t changed. Try again.')); return }
      const updated = { ...c, status: next }
      setCustomers(prev => prev.map(x => x.id === c.id ? updated : x))
      setDetail(prev => prev?.id === c.id ? updated : prev)
      toast(next === 'Locked' ? `${c.name} is locked out` : `${c.name} can sign in again`, 'success')
      setLockTarget(null)
    } catch {
      setLockError('No connection. Check your internet and try again.')
    } finally {
      setLockBusy(false)
    }
  }

  // The split only appears once the API sends a type for each customer.
  const typed = customers.some(c => c.type !== undefined)
  // The Nigeria / Abroad switch only shows once someone lives abroad (online customers only can).
  const abroadCount = customers.filter(c => livesAbroad(c.country)).length
  const placed = customers.filter(c => matchesWhere(c.country, where))
  const ofType = typed && typeFilter !== 'all' ? placed.filter(c => c.type === typeFilter) : placed
  const counts = {
    all: ofType.length,
    active: ofType.filter(c => c.status === 'Active').length,
    locked: ofType.filter(c => c.status === 'Locked').length,
    fee: ofType.filter(owesFee).length,
  }
  const typeCounts = {
    all: customers.length,
    offline: customers.filter(c => c.type === 'offline').length,
    online: customers.filter(c => c.type === 'online').length,
  }
  const overdue = customers.filter(isOverdue).length
  const shown = ofType.filter(c => filter === 'all' ? true : filter === 'active' ? c.status === 'Active' : filter === 'fee' ? owesFee(c) : c.status === 'Locked')
  const feeOwedTotal = shown.reduce((t, c) => t + (filter === 'fee' ? c.registrationFeeOwed ?? 0 : 0), 0)
  const paginated = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const hasProfileFields = (c: Customer) => 'gender' in c || 'state' in c || 'lga' in c

  return (
    <>
      <PageHeader
        title="Customers"
        sub={loading && !customers.length ? 'Loading…' : failed && !customers.length ? 'Customers across all agents.' : `${typeCounts.all.toLocaleString('en-NG')} customer${typeCounts.all === 1 ? '' : 's'} across all agents${typed && overdue ? ` · ${overdue} cash saver${overdue === 1 ? '' : 's'} not paid in ${OVERDUE_DAYS}+ days` : ''}${filter === 'fee' && feeOwedTotal > 0 ? ` · ${naira(feeOwedTotal)} in registration fees still owed` : ''}`}
      />

      <div className="toolbar">
        <SearchField value={search} onChange={setSearch} placeholder="Name, customer ID or phone" label="Search customers" />
        {typed && (
          <Segmented<TypeFilter> label="Customer type" value={typeFilter} onChange={setTypeFilter} options={[
            { value: 'all', label: 'All types', count: typeCounts.all },
            { value: 'offline', label: 'Cash savers', count: typeCounts.offline },
            { value: 'online', label: 'Online', count: typeCounts.online },
          ]} />
        )}
        {(abroadCount > 0 || where !== 'all') && (
          <Segmented<WhereFilter> label="Where customers live" value={where} onChange={setWhere} options={[
            { value: 'all', label: 'All places', count: customers.length },
            { value: 'nigeria', label: 'Nigeria', count: customers.length - abroadCount },
            { value: 'abroad', label: 'Abroad', count: abroadCount },
          ]} />
        )}
        <Segmented<Filter> label="Filter customers" value={filter} onChange={setFilter} options={[
          { value: 'all', label: 'All', count: failed && !customers.length ? undefined : counts.all },
          { value: 'active', label: 'Active', count: failed && !customers.length ? undefined : counts.active },
          { value: 'locked', label: 'Locked', count: failed && !customers.length ? undefined : counts.locked },
          // Only while someone owes it: customers whose registration fee is still coming out of their savings.
          ...(counts.fee > 0 || filter === 'fee' ? [{ value: 'fee' as const, label: 'Fee owed', count: counts.fee }] : []),
        ]} />
      </div>

      <section className="card" aria-label="Customers">
        {loading && !customers.length ? <TableSkeleton rows={8} cols={6} />
          : failed ? <LoadError what="customers" onRetry={load} />
          : shown.length === 0 ? (
            q ? <Empty icon="search" title={`No customers match “${q}”`} text="Check the spelling, or search by customer ID or phone number." />
              : where === 'abroad' && filter === 'all' ? <Empty icon="check" title="Nothing here" text={typed && typeFilter === 'offline' ? 'Cash savers all live in Nigeria.' : 'No customers live abroad.'} />
              : filter !== 'all' ? <Empty icon="check" title="Nothing here" text={filter === 'locked' ? 'No customers are locked right now.' : filter === 'fee' ? 'Every registration fee is paid.' : 'No active customers right now.'} />
              : typed && typeFilter !== 'all' ? <Empty icon="customers" title={typeFilter === 'offline' ? 'No cash savers yet' : 'No online customers yet'}
                  text={typeFilter === 'offline' ? 'Customers an agent enrols and collects cash from show here.' : 'Customers who sign up from an agent’s invite show here.'} />
              : <Empty icon="customers" title="No customers yet" text="Customers show here once an agent enrols them." />
          ) : (
            <>
              <div className="tbl-wrap tbl-stack">
                <table>
                  <thead>
                    <tr>
                      <th>Customer</th><th>Phone</th><th>Agent</th>
                      <th className="num">Savings balance</th><th className="num">Active plans</th>
                      {typed && <th>Last paid</th>}
                      <th>Status</th>{!typed && <th>Enrolled</th>}<th><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginated.map(c => (
                      <tr key={c.id}>
                        <td>
                          <button type="button" className="cm-cell-btn" onClick={() => setDetail(c)} aria-label={`View ${c.name}`}>
                            <Avatar name={c.name} photoUrl={c.photoUrl} tone={c.status === 'Active' ? 'blue' : 'red'} />
                            <span>
                              <span className="td-name">{c.name}</span>
                              <span className="td-sub">{c.customerId}{c.type && <> · <TypeBadge type={c.type} /></>}</span>
                              {livesAbroad(c.country) && <span className="td-sub cm-abroad"><AbroadTag country={c.country} /></span>}
                            </span>
                          </button>
                        </td>
                        <td data-label="Phone" className="cm-nowrap">{c.phone}</td>
                        <td data-label="Agent">
                          <div className="td-name">{c.agentName}</div>
                          <div className="td-sub">{c.agentId}</div>
                        </td>
                        <td className="num cm-strong" data-label="Savings balance">{naira(c.totalBalance)}</td>
                        <td className="num" data-label="Active plans">{c.activePlans}</td>
                        {typed && (
                          <td data-label="Last paid" className={`cm-nowrap${isOverdue(c) ? ' cm-late' : ' cm-sub2'}`}>{lastPaidText(c.lastPaidAt)}</td>
                        )}
                        <td data-label="Status"><StatusBadge status={c.status} /></td>
                        {!typed && <td data-label="Enrolled" className="cm-nowrap cm-sub2">{shortDate(c.createdAt)}</td>}
                        <td>
                          <div className="a-row-actions">
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => setDetail(c)}>View</button>
                            {(c.status === 'Active' || c.status === 'Locked') && (
                              <button type="button" className={`btn btn-sm ${c.status === 'Active' ? 'btn-outline' : 'btn-soft'}`} onClick={() => askLock(c)}>
                                {c.status === 'Active' ? 'Lock' : 'Unlock'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} pageSize={PAGE_SIZE} total={shown.length} onPage={setPage} />
            </>
          )}
      </section>

      {detail && (
        <Modal icon="customers" size="lg" title={detail.name} sub={detail.customerId} onClose={() => setDetail(null)}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setDetail(null)}>Close</button>
            <Link className="btn btn-outline" href={`/superadmin/support?customer=${encodeURIComponent(detail.id)}`}>Message</Link>
            <button type="button" className="btn btn-outline" onClick={() => { setEditFor(detail); setDetail(null) }}>Edit details</button>
            <button type="button" className="btn btn-outline" onClick={() => { setSendCodeFor(detail); setDetail(null) }}>Send reset code</button>
            <button type="button" className="btn btn-outline" onClick={() => { setClearLockFor(detail); setDetail(null) }}>Clear sign-in lock</button>
            <button type="button" className="btn btn-outline" onClick={() => { setResetError(''); setResetDeviceFor(detail); setDetail(null) }}>Reset device</button>
            {detail.photoUrl && <button type="button" className="btn btn-outline" onClick={() => { setAskPhotoFor(detail); setDetail(null) }}>Ask for new photo</button>}
            {(detail.status === 'Active' || detail.status === 'Locked') && (
              <button type="button" className={`btn ${detail.status === 'Active' ? 'btn-danger' : 'btn-green'}`} onClick={() => { const c = detail; setDetail(null); askLock(c) }}>
                {detail.status === 'Active' ? 'Lock account' : 'Unlock account'}
              </button>
            )}
          </>}>
          <div className="cm-detail-hd">
            <Avatar name={detail.name} photoUrl={detail.photoUrl} tone={detail.status === 'Active' ? 'blue' : 'red'} />
            <StatusBadge status={detail.status} />
            {detail.type && <TypeBadge type={detail.type} />}
          </div>

          <div className="cm-sec">
            <h3 className="cm-sec-title">Contact</h3>
            <dl className="dlg-ledger">
              <DlRow label="Phone">{detail.phone}</DlRow>
              <DlRow label="Email">{orDash(detail.email)}</DlRow>
              <DlRow label="Address">{orDash(detail.address)}</DlRow>
              {full && <DlRow label="Date of birth">{orNotRecorded(full.dob ? shortDate(full.dob) : null)}</DlRow>}
            </dl>
          </div>

          {full && (
            <div className="cm-sec">
              <h3 className="cm-sec-title">Next of kin</h3>
              <dl className="dlg-ledger">
                <DlRow label="Name">{orDash(full.nokName)}</DlRow>
                <DlRow label="Relationship">{orDash(full.nokRelation)}</DlRow>
                <DlRow label="Phone">{orDash(full.nokPhone)}</DlRow>
              </dl>
            </div>
          )}

          {hasProfileFields(detail) && (
            <div className="cm-sec">
              <h3 className="cm-sec-title">Profile</h3>
              <dl className="dlg-ledger">
                <DlRow label="Gender">{orNotRecorded(detail.gender)}</DlRow>
                {detail.country && detail.country !== 'NG' ? <>
                  <DlRow label="Country">{countryName(detail.country)}</DlRow>
                  <DlRow label="Town or city">{orNotRecorded(detail.city)}</DlRow>
                </> : <>
                  <DlRow label="State">{orNotRecorded(detail.state)}</DlRow>
                  <DlRow label="LGA">{orNotRecorded(detail.lga)}</DlRow>
                </>}
              </dl>
            </div>
          )}

          <div className="cm-sec">
            <h3 className="cm-sec-title">Agent</h3>
            <dl className="dlg-ledger">
              <DlRow label="Name">{detail.agentName}</DlRow>
              <DlRow label="Agent ID">{detail.agentId}</DlRow>
            </dl>
          </div>

          {full?.referral && (full.referral.code || full.referral.referredBy || full.referral.referralDropped || full.referral.bonusBalance > 0) && (
            <div className="cm-sec">
              <h3 className="cm-sec-title">Referral</h3>
              <dl className="dlg-ledger">
                {full.referral.code && <DlRow label="Code">{full.referral.code}</DlRow>}
                {full.referral.referredBy && <DlRow label="Referred by">{full.referral.referredBy}</DlRow>}
                {!full.referral.referredBy && full.referral.referralDropped && <DlRow label="Referred by">{full.referral.referralDropped}</DlRow>}
                <DlRow label="Has referred">{full.referral.referredCount}</DlRow>
                <DlRow label="Referral bonus">{naira(full.referral.bonusBalance)}</DlRow>
              </dl>
            </div>
          )}

          <div className="cm-sec">
            <h3 className="cm-sec-title">Savings</h3>
            <dl className="dlg-ledger">
              <DlRow label="Total balance"><span className="cm-strong">{naira(detail.totalBalance)}</span></DlRow>
              {owesFee(detail) && <DlRow label="Registration fee owed">{naira(detail.registrationFeeOwed ?? 0)}, from their next savings</DlRow>}
              <DlRow label="Active plans">{detail.activePlans}</DlRow>
              {detail.lastPaidAt !== undefined && (
                <DlRow label="Last paid">
                  <span className={isOverdue(detail) ? 'cm-late' : undefined}>
                    {detail.lastPaidAt ? `${lastPaidText(detail.lastPaidAt)} · ${shortDate(detail.lastPaidAt)}` : 'Never'}
                  </span>
                </DlRow>
              )}
              <DlRow label="Enrolled">{shortDate(detail.createdAt)}</DlRow>
            </dl>
          </div>

          <div className="cm-sec">
            <h3 className="cm-sec-title">Plans{full ? ` (${full.plans.length})` : ''}</h3>
            {fullState === 'loading' && !full && <p className="cm-sub2">Loading plans…</p>}
            {fullState === 'failed' && <p className="cm-late">Couldn’t load the plans. Close this and open the customer again.</p>}
            {full && full.plans.length === 0 && <p className="cm-sub2">This customer has no savings plans.</p>}
            {full?.plans.map(p => (
              <div key={p.id} className="cm-sec">
                <h4 className="cm-sec-title">{p.goal} · <StatusBadge status={p.status} /></h4>
                <dl className="dlg-ledger">
                  <DlRow label="Saves">{isFlexible(p.cadence) ? `Flexible, any amount, for ${p.periodDays} days` : <>{naira(p.dailyAmount)} {p.cadence === 'daily' ? 'a day' : `per ${p.cadence.replace(/ly$/, '')}`} for {p.periodDays} days</>}</DlRow>
                  <DlRow label="Balance"><span className="cm-strong">{naira(p.balance)}</span></DlRow>
                  {p.interestAccrued > 0 && <DlRow label="Interest earned">{naira(p.interestAccrued)}</DlRow>}
                  <DlRow label="Runs">{shortDate(p.startDate)} to {shortDate(p.maturityDate)}</DlRow>
                </dl>
                {full.transactionsHidden ? null : p.transactions.length === 0 ? <p className="cm-sub2">No transactions on this plan yet.</p> : <TxnList txns={p.transactions} />}
              </div>
            ))}
            {full && full.otherTransactions.length > 0 && (
              <div className="cm-sec">
                <h4 className="cm-sec-title">Other transactions</h4>
                <TxnList txns={full.otherTransactions} />
              </div>
            )}
          </div>
        </Modal>
      )}

      {lockTarget && (
        <ConfirmModal icon="locked"
          title={lockTarget.status === 'Active' ? `Lock ${lockTarget.name}?` : `Unlock ${lockTarget.name}?`}
          body={lockTarget.status === 'Active'
            ? <>{lockTarget.name} ({lockTarget.customerId}) won’t be able to sign in until you unlock them. Their {naira(lockTarget.totalBalance)} in savings stays as it is.</>
            : <>{lockTarget.name} ({lockTarget.customerId}) will be able to sign in again.</>}
          confirmLabel={lockTarget.status === 'Active' ? 'Lock account' : 'Unlock account'}
          danger={lockTarget.status === 'Active'}
          busy={lockBusy} error={lockError}
          onConfirm={toggleLock} onClose={() => setLockTarget(null)}
        />
      )}

      {resetDeviceFor && (
        <ConfirmModal icon="locked" title={`Reset ${resetDeviceFor.name}’s device?`}
          body={<>{resetDeviceFor.name} ({resetDeviceFor.customerId}) will be signed out on their current phone, and any fingerprint sign-in there stops working. They can then sign in with their password on a new phone, and that phone becomes their device. Their savings and password stay as they are.</>}
          confirmLabel="Reset device" busy={resetBusy} error={resetError}
          onConfirm={resetDevice} onClose={() => setResetDeviceFor(null)} />
      )}
      {toastNode}
      {clearLockFor && (
        <ClearSignInLockModal id={clearLockFor.id} name={clearLockFor.name} onClose={() => setClearLockFor(null)}
          onDone={msg => { setClearLockFor(null); toast(msg, 'success') }} />
      )}
      {editFor && (
        <EditProfileModal who="customer" id={editFor.id} name={editFor.name} onClose={() => setEditFor(null)}
          onSaved={msg => { setEditFor(null); toast(msg, 'success'); load() }} />
      )}
      {askPhotoFor && (
        <AskPhotoModal id={askPhotoFor.id} name={askPhotoFor.name} onClose={() => setAskPhotoFor(null)}
          onSent={() => { const n = askPhotoFor.name; setAskPhotoFor(null); toast(`Their agent is asked for a new photo of ${n}`, 'success') }} />
      )}
      {sendCodeFor && (
        <SendResetCodeModal actorType="customer" id={sendCodeFor.id} name={sendCodeFor.name} onClose={() => setSendCodeFor(null)}
          onSent={msg => { setSendCodeFor(null); toast(msg, 'success') }} />
      )}
    </>
  )
}

/** Asks the customer's agent for a new photo. Agents can't replace an approved photo until this is sent. */
function AskPhotoModal({ id, name, onClose, onSent }: { id: string; name: string; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = reason.trim().length >= 3

  async function send() {
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/admin/customers/${id}/ask-photo`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
      })
      const data: { ok?: boolean; error?: string } = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) { setError(data.error ?? 'The request wasn’t sent. Try again.'); return }
      onSent()
    } catch {
      setError('No connection. Check your internet and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Ask for a new photo of ${name}`} sub="Their agent sees this and takes a new photo. The current photo stays until you approve the new one." icon="camera" busy={busy} error={error} onClose={onClose}
      footer={<>
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-green" disabled={busy || !ready} aria-busy={busy} onClick={send}>{busy ? 'Sending…' : 'Ask agent'}</button>
      </>}>
      <Field id="ap-reason" label="Why is a new photo needed?">
        <textarea className="a-input" id="ap-reason" rows={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
      </Field>
    </Modal>
  )
}
