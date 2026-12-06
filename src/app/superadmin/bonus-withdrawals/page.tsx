'use client'

// Customers asking for their referral bonus to be sent to a bank. Staff pay by hand from the company account, then
// mark the request Paid; or reject it with a reason, which puts the money back in the customer's referral bonus.
import { useCallback, useEffect, useState } from 'react'
import { accountNameMatches } from '@/lib/account-name-match'
import { ConfirmModal, Empty, Field, LoadError, Modal, PageHeader, Segmented, TableSkeleton, dateTime, naira, useToast } from '../_components/admin-ui'

type Status = 'Pending' | 'Paid' | 'Rejected'
interface Row {
  id: string; ref: string; amount: number; bankName: string; accountNumber: string; accountName: string; status: Status
  adminNote: string | null; requestedAt: string; decidedAt: string | null; decidedBy: string | null
  customer: { firstName: string; lastName: string; customerId: string; phone: string }
}

export default function BonusWithdrawalsPage() {
  const [status, setStatus] = useState<Status>('Pending')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [paying, setPaying] = useState<Row | null>(null)
  const [rejecting, setRejecting] = useState<Row | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [toastNode, toast] = useToast()

  const load = useCallback(async () => {
    setFailed(false); setRows(null)
    try {
      const res = await fetch(`/api/admin/bonus-withdrawals?status=${status}`, { cache: 'no-store' })
      if (!res.ok) throw new Error()
      setRows((await res.json() as { rows: Row[] }).rows)
    } catch { setFailed(true) }
  }, [status])
  useEffect(() => { load() }, [load])

  async function decide(row: Row, decision: 'Paid' | 'Rejected') {
    setBusy(true); setErr('')
    try {
      const res = await fetch(`/api/admin/bonus-withdrawals/${encodeURIComponent(row.id)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note }),
      })
      const d = await res.json().catch(() => ({})) as { error?: string }
      if (!res.ok) { setErr(d.error ?? 'That didn’t go through. Try again.'); return }
      setPaying(null); setRejecting(null); setNote('')
      toast(decision === 'Paid' ? 'Marked as paid. The customer has been told.' : 'Rejected. The money is back in their referral bonus.', 'success')
      load()
    } catch { setErr('We couldn’t reach the server. Try again.') }
    finally { setBusy(false) }
  }

  const who = (r: Row) => `${r.customer.firstName} ${r.customer.lastName}`

  return (
    <>
      <PageHeader title="Bonus withdrawals" sub="Online customers asking for their referral bonus to be sent to their bank. Pay it from the company account, then mark it paid." />
      <div className="ma-tabs">
        <Segmented<Status> label="Status" value={status} onChange={setStatus} options={[
          { value: 'Pending', label: 'Waiting' }, { value: 'Paid', label: 'Paid' }, { value: 'Rejected', label: 'Rejected' },
        ]} />
      </div>

      <section className="card">
        {failed ? <LoadError what="bonus withdrawals" onRetry={load} />
          : !rows ? <TableSkeleton rows={4} cols={5} />
          : rows.length === 0 ? <Empty icon="gift" title={status === 'Pending' ? 'Nothing waiting' : `No ${status.toLowerCase()} withdrawals`} text={status === 'Pending' ? 'New requests appear here.' : 'They appear here once decided.'} />
          : (
            <div className="tbl-wrap tbl-stack">
              <table>
                <thead><tr><th>Customer</th><th>Pay to</th><th className="num">Amount</th><th>{status === 'Pending' ? 'Asked' : 'Decided'}</th>{status === 'Pending' && <th><span className="sr-only">Actions</span></th>}</tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.id}>
                      <td data-label="Customer">{who(r)}<span className="ui-block am-muted">{r.customer.customerId} · {r.customer.phone}</span></td>
                      <td data-label="Pay to">{r.accountName}<span className="ui-block am-muted">{r.bankName} · {r.accountNumber}</span>{!accountNameMatches(r.customer, r.accountName) && <span className="ui-block bdg bdg-a">Name differs from the customer’s</span>}</td>
                      <td className="num am-strong" data-label="Amount">{naira(r.amount)}</td>
                      <td className="am-muted am-nowrap" data-label={status === 'Pending' ? 'Asked' : 'Decided'}>
                        {dateTime(status === 'Pending' ? r.requestedAt : (r.decidedAt ?? r.requestedAt))}
                        {r.decidedBy && <span className="ui-block">by {r.decidedBy}</span>}
                        {r.adminNote && <span className="ui-block">{r.adminNote}</span>}
                      </td>
                      {status === 'Pending' && (
                        <td data-label="">
                          <div className="a-row-actions">
                            <button type="button" className="btn btn-sm btn-green" onClick={() => { setErr(''); setPaying(r) }}>Mark paid</button>
                            <button type="button" className="btn btn-sm btn-outline" onClick={() => { setErr(''); setNote(''); setRejecting(r) }}>Reject</button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      {paying && (
        <ConfirmModal title={`Mark ${naira(paying.amount)} as paid?`} confirmLabel="Mark paid" busy={busy} error={err || undefined} icon="gift"
          body={<>Only once you’ve sent {naira(paying.amount)} to <b>{paying.accountName}</b>, {paying.bankName} {paying.accountNumber}. Check the account name in your bank app before paying.{!accountNameMatches(paying.customer, paying.accountName) && <> <b>The account name doesn’t match {who(paying)}.</b> Call them on {paying.customer.phone} first.</>}</>}
          onConfirm={() => decide(paying, 'Paid')} onClose={() => setPaying(null)} />
      )}
      {rejecting && (
        <Modal icon="error" tone="danger" title="Reject this withdrawal?" sub={`${naira(rejecting.amount)} goes back into ${who(rejecting)}’s referral bonus.`} error={err || undefined}
          onClose={() => setRejecting(null)} busy={busy}
          footer={<>
            <button type="button" className="btn btn-outline" onClick={() => setRejecting(null)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => decide(rejecting, 'Rejected')} disabled={busy || !note.trim()}>{busy ? 'Rejecting…' : 'Reject'}</button>
          </>}>
          <Field id="bw-note" label="Why?" hint="The customer sees this.">
            <textarea id="bw-note" className="a-input" rows={3} maxLength={300} value={note} onChange={e => setNote(e.target.value)} />
          </Field>
        </Modal>
      )}
      {toastNode}
    </>
  )
}
