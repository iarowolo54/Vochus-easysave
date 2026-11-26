import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { verifyApprovalPin } from '@/lib/approval-pin'
import { createRecipient, initiateTransfer, PaystackRejected, verifyTransfer } from '@/lib/paystack'
import { logAudit } from '@/lib/audit'
import { redemptionCompletionOps, ConflictError } from '@/lib/redemption-complete'
import { BALANCE_CHANGED, balanceUnchanged, CASH_NEEDS_ACTIVE_AGENT, claimPlanForPayout, NO_MONEY_LEFT, reopenPlanAfterNoTransfer, settlePlanAfterPayout, TRANSFER_ACCEPTED } from '@/lib/redemption-balance'
import { getPayoutMode } from '@/lib/payout-mode'
import { heldForNameCheck, isBankMethod } from '@/lib/payout-account'
import { asCustomerType } from '@/lib/customer-type'
import { notifications, notify } from '@/lib/notifications'
import {
  notifyCustomerRedemptionPaid,
  notifyCustomerRedemptionDeclined,
  notifyAgentRedemptionPaid,
  notifyAgentRedemptionDeclined,
} from '@/lib/payout-notify'

const OPEN_STATUSES = ['Pending', 'TokenValidated', 'AgentApproved']

/**
 * Manual-mode customer/agent notifications for a decided redemption. Best-effort: loads the
 * contacts itself and swallows every error so it can never fail an already-committed decision.
 */
async function notifyManualOutcome(
  outcome: { kind: 'paid' } | { kind: 'declined'; reason: string },
  r: { ref: string; netPayout: number; balance: number; penalty: number; payoutMethod: string | null; bankName: string | null; accountNumber: string | null; accountName: string | null; savingsPlan: { goal: string } },
  customerId: string,
  agentId: string,
): Promise<void> {
  try {
    const [customer, agent] = await Promise.all([
      prisma.customer.findUnique({ where: { id: customerId }, select: { firstName: true, lastName: true, email: true, phone: true, type: true } }),
      prisma.agent.findUnique({ where: { id: agentId }, select: { email: true, phone: true } }),
    ])
    if (!customer) return
    const type = asCustomerType(customer.type)
    const customerName = `${customer.firstName} ${customer.lastName}`
    const base = {
      amountNaira: r.netPayout,
      ref: r.ref,
      firstName: customer.firstName,
      planGoal: r.savingsPlan.goal,
      balanceNaira: r.balance,
      feeNaira: r.penalty,
      method: isBankMethod(r.payoutMethod) ? 'Bank transfer' : 'Cash',
      bankName: r.bankName,
      accountNumber: r.accountNumber,
      accountName: r.accountName,
    }
    if (outcome.kind === 'paid') {
      await notifyCustomerRedemptionPaid(customer, type, base)
      if (agent) await notifyAgentRedemptionPaid(agent, { customerName, ...base })
    } else {
      await notifyCustomerRedemptionDeclined(customer, type, { ...base, reason: outcome.reason })
      if (agent) await notifyAgentRedemptionDeclined(agent, { customerName, ...base, reason: outcome.reason })
    }
  } catch (err) {
    console.error('[early-redemption] manual notify failed:', err instanceof Error ? err.message : 'unknown error')
  }
}

const conflict = (error = 'Already processed') => NextResponse.json({ error }, { status: 409 })

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('redemptions', 'manage')
  if (!guard.ok) return guard.response
  const session = guard.session

  const { id } = await context.params
  const body = await req.json()
  const { action, pin } = body

  if (action === 'approve') {
    if (!pin) return NextResponse.json({ error: 'Approval PIN required' }, { status: 400 })
    const pinCheck = await verifyApprovalPin(session, pin)
    if (!pinCheck.ok) return pinCheck.response
  }

  const record = await prisma.earlyRedemption.findUnique({
    where: { id },
    include: {
      savingsPlan: {
        include: { customer: { select: { agentId: true, id: true, firstName: true, lastName: true } } },
      },
    },
  })

  if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Waiting for a Paystack code can be rejected too, once Paystack confirms the transfer hasn't gone (below).
  const decidable = action === 'reject' ? [...OPEN_STATUSES, 'AwaitingOTP'] : OPEN_STATUSES
  if (!decidable.includes(record.status)) return conflict('Already decided')

  const decidedBy = guard.actor.name

  if (action === 'reject') {
    // The money goes back on the plan, so first make sure it didn't leave. No clear answer means no release.
    if (record.status === 'AwaitingOTP') {
      let stillUnsent = false
      try {
        const { status, raw } = await verifyTransfer(record.ref)
        // Not otp: a transfer still waiting for its code can yet be finished, so this waits until it expires.
        stillUnsent = raw?.reference === record.ref && NO_MONEY_LEFT.includes(status)
      } catch {
        /* treated as no clear answer */
      }
      if (!stillUnsent) return conflict('Paystack hasn’t confirmed this transfer is dead, so it can’t be rejected yet. A code expires about 30 minutes after it’s sent. Use Check with Paystack then.')
    }
    const customerName = `${record.savingsPlan.customer.firstName} ${record.savingsPlan.customer.lastName}`
    const planBalance = record.savingsPlan.balance
    const agentForBal = await prisma.agent.findUnique({
      where: { id: record.savingsPlan.customer.agentId },
      select: { walletBalance: true, name: true },
    })

    try {
      await prisma.$transaction(async (tx) => {
        // notify: collectionDeclined
        const claim = await tx.earlyRedemption.updateMany({
          // decidedAt too: if this moved on and came back while the admin was deciding, it's a different request now.
          where: { id, status: record.status, decidedAt: record.decidedAt },
          data: { status: 'Rejected', decidedAt: new Date(), decidedBy },
        })
        if (claim.count === 0) throw new ConflictError()
        const typed = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 200) : null
        await notify(tx, notifications.collectionDeclined({
          id, customerId: record.savingsPlan.customer.id, agentId: record.savingsPlan.customer.agentId, customerName,
          amount: record.netPayout, reason: typed,
        }))
        // AwaitingOTP took the balance off the plan when it was pre-claimed, so it goes back on top of anything since.
        if (record.status === 'AwaitingOTP') {
          await reopenPlanAfterNoTransfer(tx, record.savingsPlanId, record.balance, 'Active')
          return
        }
        // Another request on this plan may already have closed it for a payout; don't reopen that.
        await tx.savingsPlan.updateMany({
          where: { id: record.savingsPlanId, status: { not: 'Redeemed' } },
          data: { status: 'Active' },
        })
      })
    } catch (err) {
      if (err instanceof ConflictError) return conflict('Already decided')
      throw err
    }

    logAudit({
      action: 'early_redemption_rejected',
      entity: 'EarlyRedemption',
      entityId: id,
      details: `Admin rejected ${record.ref} — customer ${customerName} ${record.status === 'AwaitingOTP' ? `₦${record.balance.toLocaleString()} put back on the plan, on top of ₦${planBalance.toLocaleString()}, now Active` : `balance ₦${planBalance.toLocaleString()} left on the plan`} | agent wallet ₦${(agentForBal?.walletBalance ?? 0).toLocaleString()}`,
      actorType: guard.actor.type,
      actorId: guard.actor.id,
      actorName: guard.actor.name,
    })

    // Manual mode: tell the customer + agent. Mode read and notify are isolated — the reject is committed.
    try {
      if ((await getPayoutMode()).customer === 'manual') {
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 200) : 'declined by admin'
        await notifyManualOutcome({ kind: 'declined', reason }, record, record.savingsPlan.customer.id, record.savingsPlan.customer.agentId)
      }
    } catch {
      /* best-effort */
    }
    return NextResponse.json({ ok: true, status: 'Rejected' })
  }

  if (action === 'approve') {
    // A request with a code has to be confirmed with it first; only an admin's own request (no code) can skip that.
    if (record.status === 'Pending' && record.tokenExpiry) {
      return conflict('The customer hasn’t confirmed this request with their code yet, so it can’t be approved. You can reject it.')
    }
    // The customer's agent has to approve a confirmed request before the office pays it.
    if (record.status === 'TokenValidated') {
      return conflict('The agent hasn’t approved this request yet, so it can’t be paid. You can reject it.')
    }
    // An agent's payout in another name goes ahead only if the admin has seen both names and says so, with their PIN.
    const nameOverride = heldForNameCheck(record, record.savingsPlan.customer)
    if (nameOverride && body.overrideNameMismatch !== true) {
      return conflict(`This account is in the name ${record.accountName}, not ${record.savingsPlan.customer.firstName} ${record.savingsPlan.customer.lastName}. Compare the names before approving.`)
    }
    // Never pay out a plan that has already been redeemed.
    if (record.savingsPlan.status === 'Redeemed' || record.savingsPlan.balance <= 0) {
      return NextResponse.json({ error: 'This plan has already been redeemed' }, { status: 409 })
    }
    // Money arrived since the request: block, so the payout can't wipe it. The claims below re-check atomically.
    if (!balanceUnchanged(record.savingsPlan.balance, record.balance)) return conflict(BALANCE_CHANGED)
    // Manual mode changes only the payout rail: no Paystack, same ledger. A throw here => 500 (fail closed).
    const agentId = record.savingsPlan.customer.agentId
    const customerId = record.savingsPlan.customer.id
    const isBankTransfer = record.payoutMethod === 'Bank Transfer' || record.payoutMethod === 'BankTransfer'
    // Cash reaches the customer through the agent's wallet, so it can't go through an agent who isn't active.
    if (!isBankTransfer) {
      const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { status: true } })
      if (agent?.status !== 'Active') return conflict(CASH_NEEDS_ACTIVE_AGENT)
    }
    // Manual applies to bank transfers only; Cash never reads the mode. A throw here => 500 (fail closed).
    const manualBank = isBankTransfer && (await getPayoutMode()).customer === 'manual'
    const originalStatus = record.status
    const originalPlanStatus = record.savingsPlan.status
    const originalPlanBalance = record.savingsPlan.balance

    // Recorded as the decision it is, before any money moves, because several paths end before the payout is booked.
    if (nameOverride) {
      await logAudit({
        action: 'early_redemption_name_override',
        entity: 'EarlyRedemption',
        entityId: id,
        details: `${decidedBy} authorised ${record.ref} with their PIN despite a name mismatch: customer ${record.savingsPlan.customer.firstName} ${record.savingsPlan.customer.lastName}, account name ${record.accountName}, ${record.bankName} ending ${record.accountNumber?.slice(-4)}, payout ₦${record.netPayout.toLocaleString()}`,
        actorType: 'admin',
        actorId: (session.user as any).id,
        actorName: decidedBy,
      })
    }

    let paystackRecipientCode: string | null = null
    let paystackTransferCode: string | null = null
    let bankTransferStatus: string | null = null

    if (isBankTransfer && !manualBank) {
      if (!record.accountNumber || !record.bankCode || !record.accountName) {
        return NextResponse.json({ error: 'Bank account details missing on this redemption record' }, { status: 400 })
      }

      // Claim BEFORE Paystack: record OPEN -> Processing and the plan -> Redeemed/0, atomically.
      // A concurrent approve (or the agent redemption path) claims nothing and never reaches Paystack.
      try {
        await prisma.$transaction(async (tx) => {
          // notify: none — internal claim before Paystack is called; the customer hears when it is paid or declined
          const claim = await tx.earlyRedemption.updateMany({
            where: { id, status: { in: OPEN_STATUSES } },
            // decidedAt marks when the transfer was started, so verify can tell a call still running from a dead one.
            data: { status: 'Processing', decidedAt: new Date() },
          })
          if (claim.count === 0) throw new ConflictError()
          const refused = await claimPlanForPayout(tx, record.savingsPlanId, record.balance)
          if (refused) throw new ConflictError(refused)
        })
      } catch (err) {
        if (err instanceof ConflictError) return conflict(err.message || 'Already processed')
        throw err
      }

      // Undo the claim when no transfer was started, so the admin can retry.
      const releaseClaim = () =>
        prisma.$transaction(async (tx) => {
          // notify: none — the claim is undone because no transfer started; nothing changed for the customer
          const rel = await tx.earlyRedemption.updateMany({
            where: { id, status: 'Processing', paystackTransferCode: null },
            data: { status: originalStatus, decidedAt: null },
          })
          if (rel.count === 1) await reopenPlanAfterNoTransfer(tx, record.savingsPlanId, originalPlanBalance, originalPlanStatus)
        })

      let transferRequested = false
      let transferStarted = false
      try {
        const customerName = `${record.savingsPlan.customer.firstName} ${record.savingsPlan.customer.lastName}`
        paystackRecipientCode = await createRecipient(
          record.accountName,
          record.accountNumber,
          record.bankCode,
        )
        transferRequested = true
        const transfer = await initiateTransfer(
          record.netPayout,
          paystackRecipientCode,
          `Vochus Easy Save redemption — ${customerName} (${record.ref})`,
          record.ref,
        )
        paystackTransferCode = transfer.transferCode
        bankTransferStatus = transfer.status

        if (NO_MONEY_LEFT.includes(transfer.status)) {
          await releaseClaim()
          return NextResponse.json({ error: `Paystack transfer ${transfer.status}. Check your Paystack balance and try again.` }, { status: 502 })
        }
        transferStarted = true

        // Paystack requires OTP finalisation — pause and wait for admin to enter it.
        if (transfer.status === 'otp') {
          // notify: none — internal step, Paystack now wants the staff member's code
          await prisma.earlyRedemption.updateMany({
            where: { id, status: 'Processing' },
            data: {
              status: 'AwaitingOTP',
              paystackRecipientCode,
              paystackTransferCode,
              bankTransferStatus,
            },
          })
          return NextResponse.json({
            ok: true,
            status: 'AwaitingOTP',
            transferCode: paystackTransferCode,
            message: 'Paystack has sent an OTP to your transfer-approval phone. Enter it to complete the payout.',
          })
        }

        // Not a status we can book as paid. It stays here, with what Paystack said, for Check with Paystack.
        if (!TRANSFER_ACCEPTED.includes(transfer.status)) {
          // notify: none — outcome unclear, left for Check with Paystack, which notifies when it settles
          await prisma.earlyRedemption.updateMany({
            where: { id, status: 'Processing' },
            data: { paystackRecipientCode, paystackTransferCode, bankTransferStatus },
          })
          return NextResponse.json({ ok: true, status: 'Processing', bankTransferStatus })
        }
      } catch (err) {
        // Release only when no transfer can exist: Paystack was never asked, or definitely said no. A timeout
        // may still have gone through, so releasing then would allow a second transfer. Check it with verify.
        const noTransfer = !transferRequested || (!transferStarted && err instanceof PaystackRejected)
        if (!noTransfer) {
          console.error('early-redemption approve: transfer outcome unknown, left Processing', id, err instanceof Error ? err.name : 'unknown')
          return NextResponse.json({ error: 'We couldn’t confirm this transfer with Paystack, and it may still go through. Don’t approve it again. Use Check with Paystack on this request.' }, { status: 502 })
        }
        await releaseClaim()
        return NextResponse.json({ error: `Paystack transfer failed: ${err instanceof Error ? err.message : 'unknown error'}` }, { status: 502 })
      }
    }

    const agentForBalance = await prisma.agent.findUnique({ where: { id: agentId }, select: { walletBalance: true } })
    const walletAfter = isBankTransfer
      ? (agentForBalance?.walletBalance ?? 0)
      : (agentForBalance?.walletBalance ?? 0) + record.netPayout

    let reviewNeeded = false
    try {
      reviewNeeded = await prisma.$transaction(async (tx) => {
        await redemptionCompletionOps(tx, record, agentId, customerId, {
          decidedBy,
          isBankTransfer,
          // Manual bank transfer: no Paystack pre-claim happened, so claim from OPEN and let the helper lock the plan.
          bankTransferStatus: manualBank ? 'manual' : bankTransferStatus,
          paystackRecipientCode,
          paystackTransferCode,
          claimFrom: manualBank ? OPEN_STATUSES : isBankTransfer ? 'Processing' : OPEN_STATUSES,
          walletAfter,
          // Optional transfer reference, recorded only for a manual payout (admin paid out-of-band).
          adminNote: manualBank && typeof body.adminNote === 'string' && body.adminNote.trim()
            ? body.adminNote.trim().slice(0, 200)
            : undefined,
        })
        // A transfer's plan was closed before Paystack was called, so money may have landed on it since. Cash and
        // manual payouts close it in the claim above.
        return isBankTransfer && !manualBank ? settlePlanAfterPayout(tx, record) : false
      })
    } catch (err) {
      if (err instanceof ConflictError) return conflict(err.message || 'Already processed')
      throw err
    }

    logAudit({
      action: 'early_redemption_approved',
      entity: 'EarlyRedemption',
      entityId: id,
      details: `Admin approved ${record.ref} — payout ₦${record.netPayout.toLocaleString()} via ${record.payoutMethod ?? 'Cash'} | customer ${record.savingsPlan.customer.firstName} ${record.savingsPlan.customer.lastName} balance ₦${record.balance.toLocaleString()} → ₦0 | agent wallet after ₦${walletAfter.toLocaleString()}`,
      actorType: guard.actor.type,
      actorId: guard.actor.id,
      actorName: guard.actor.name,
    })
    if (manualBank) {
      await notifyManualOutcome({ kind: 'paid' }, record, customerId, agentId)
    }
    return NextResponse.json({ ok: true, status: 'Approved', bankTransferStatus: manualBank ? 'manual' : bankTransferStatus, reviewNeeded })
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
}
