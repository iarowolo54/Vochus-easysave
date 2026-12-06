import { NextRequest, NextResponse } from 'next/server'
import { genTxnRef } from '@/lib/ref'
import { AGENT_PAID_ACTION, agentPaidAuditDetails } from '@/lib/agent-payment'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { assertSufficient, insufficientResponse, InsufficientFundsError, money } from '@/lib/wallet-guard'
import { debitAgentBalance } from '@/lib/wallet-debit'
import { creditRegistrationReward } from '@/lib/reward'
import { onFirstSaving } from '@/lib/agent-award'
import { maxSinglePayment, overCapMessage } from '@/lib/payment-cap'
import { selectActivePlan, depositCreatedAt, hasSavingOnDay, alreadySavedMessage } from '@/lib/saving-plan'
import { periodSavedOn } from '@/lib/bulk-savings'
import { depositDayInPlan, outsidePlanMessage, planHasEnded, PLAN_ENDED } from '@/lib/plan-credit'
import { creditOpenPlan, hasOpenRedemption, PLAN_CLOSED, PlanClosedError, SAVING_BLOCKED } from '@/lib/redemption-balance'
import { depositFeeOps } from '@/lib/commission-ledger'
import { takeRegistrationFee } from '@/lib/registration-fee'
import { notifications, notify } from '@/lib/notifications'
import { getFlexibleSettings, isFlexible } from '@/lib/flexible-savings'
import { photoBlockedResponse, photoSaveBlock } from '@/lib/photo-deadline'
import { isCashPeriodPlan, lagosKey, periodFor, periodPaymentError } from '@/lib/cash-periods'
import { loadCashPeriods } from '@/lib/cash-periods-db'
import { creditReferralBonus } from '@/lib/referral-bonus'

class AlreadySavedError extends Error {}
/** A cash week or month that can't take this payment: already paid in full, or less left than the amount. */
class PeriodRefusedError extends Error {
  constructor(message: string, readonly status: 400 | 409) { super(message) }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const agent = await prisma.agent.findFirst({ where: { agentId: session.user.agentId } })
  if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })

  const body = await req.json()
  const { customerId, amount, method, date, planId } = body
  const amt = parseFloat(amount)

  if (!customerId || !amt || amt <= 0) {
    return NextResponse.json({ error: 'Invalid input' }, { status: 400 })
  }

  const customer = await prisma.customer.findFirst({ where: { id: customerId, agentId: agent.id } })
  if (!customer) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
  {
    const blocked = await photoSaveBlock(prisma, customer.id, 'agent')
    if (blocked) return photoBlockedResponse(blocked)
  }

  // Save into the explicitly chosen plan. With no planId it only works when the
  // customer has exactly one Active plan — otherwise the caller must say which,
  // instead of money silently landing on "the newest plan".
  const selected = await selectActivePlan(prisma, customer.id, planId)
  if ('error' in selected) {
    if (selected.error === 'none') return NextResponse.json({ error: 'This customer has no plan open for saving. If their plan has ended, roll it over or start a new plan.' }, { status: 400 })
    if (selected.error === 'not_found') return NextResponse.json({ error: 'Plan not found for this customer' }, { status: 404 })
    return NextResponse.json({ error: 'This customer has more than one active plan — choose which plan to save into' }, { status: 400 })
  }
  const plan = selected.plan
  // An agent may pay into an online customer's plan, but it is always recorded as the agent's payment.
  const agentPaid = plan.source === 'self'

  const dates = await prisma.savingsPlan.findUnique({ where: { id: plan.id }, select: { startDate: true, maturityDate: true, cadence: true, goal: true, dailyAmount: true, periodDays: true } })
  if (!dates || planHasEnded(dates)) return NextResponse.json({ error: PLAN_ENDED }, { status: 409 })

  if (await hasOpenRedemption(prisma, plan.id)) return NextResponse.json({ error: SAVING_BLOCKED }, { status: 409 })

  const rounded = money(amt)
  // Flexible plans: any amount from the smallest deposit up, as often as the customer likes (no one-a-day rule).
  const flexible = isFlexible(dates.cadence)
  if (flexible) {
    const { minDeposit } = await getFlexibleSettings(prisma)
    if (rounded < minDeposit) return NextResponse.json({ error: `The smallest deposit is ₦${minDeposit.toLocaleString('en-NG')}.` }, { status: 400 })
  }
  // One payment can't be more than the plan's amount for the days it has left (owner's rule).
  const max = flexible ? null : maxSinglePayment(dates)
  if (max !== null && rounded > max) return NextResponse.json({ error: overCapMessage(max) }, { status: 400 })
  // SR-3: ignore a client backdate on online (self) plans.
  const createdAt = depositCreatedAt(plan.source, date)
  // A cash saving recorded for a chosen day must be for a day the plan runs (not past its end, not before its start).
  if (createdAt && !depositDayInPlan(dates, createdAt)) return NextResponse.json({ error: outsidePlanMessage(dates) }, { status: 400 })

  const priorSavings = await prisma.transaction.count({
    where: { customerId: customer.id, type: 'saving' },
  })

  const walletAfter = agent.walletBalance - rounded

  try {
    assertSufficient('Agent wallet', agent.walletBalance, rounded)
  } catch (e) {
    if (e instanceof InsufficientFundsError) return insufficientResponse(e)
    throw e
  }

  // Random, not a running count: a count repeats an existing ref once any transaction is deleted.
  const ref = genTxnRef('TXN')

  // Weekly and monthly cash plans are paid by the period: any part of what's left in it, as often as the customer brings it.
  const cashPeriod = isCashPeriodPlan({ source: plan.source, cadence: dates.cadence })

  let txn
  try {
    txn = await prisma.$transaction(async (tx) => {
      const day = createdAt ?? new Date()
      if (cashPeriod) {
        // Checked inside the write, so two quick taps can't both fit into what's left of the period.
        const period = periodFor(await loadCashPeriods(tx, { ...dates, id: plan.id }, new Date()), lagosKey(day))
        const refused = periodPaymentError(period, rounded, dates.cadence)
        if (refused) throw new PeriodRefusedError(refused, period?.left === 0 ? 409 : 400)
      } else {
        // One saving per plan per day. Checked inside the write so two quick taps can't both pass.
        if (!flexible && await hasSavingOnDay(tx, plan.id, day)) throw new AlreadySavedError()
        // An online week or month holds one saving too, and a day bought through Bulk Savings is already paid.
        if (await periodSavedOn(tx, { ...dates, id: plan.id }, day)) throw new AlreadySavedError()
      }
      // Atomically debit the agent's wallet; concurrent savings can't overdraw.
      const debited = await debitAgentBalance(tx, agent.id, 'walletBalance', rounded)
      if (!debited) throw new InsufficientFundsError('Agent wallet', agent.walletBalance, rounded)
      const fee = await depositFeeOps(tx, { planId: plan.id, agentId: agent.id, customerId: customer.id, amount: rounded, ref, day: createdAt ?? new Date() })
      // A customer paying their registration fee from savings pays it from here first.
      const reg = await takeRegistrationFee(tx, { customerId: customer.id, agentId: agent.id, planId: plan.id, available: money(rounded - fee), ref })
      const created = await tx.transaction.create({
        data: {
          ref,
          agentId: agent.id,
          customerId: customer.id,
          planId: plan.id,
          type: 'saving',
          amount: rounded,
          method: method ?? 'Cash',
          status: 'Done',
          walletAfter,
          feeTaken: fee,
          ...(agentPaid ? { paidByAgentId: agent.id } : {}),
          ...(createdAt ? { createdAt } : {}),
        },
      })
      // notify: savingsReceived
      await creditOpenPlan(tx, plan.id, money(rounded - fee - reg))
      await notify(tx, notifications.savingsReceived({
        ref, customerId: customer.id, agentId: agent.id, customerName: `${customer.firstName} ${customer.lastName}`,
        planGoal: dates.goal, amount: rounded, fee, registrationFee: reg, onlineTransfer: false, paidByAgent: agentPaid ? agent.name : null,
      }))
      return created
    })
  } catch (e) {
    if (e instanceof InsufficientFundsError) return insufficientResponse(e)
    if (e instanceof AlreadySavedError) return NextResponse.json({ error: alreadySavedMessage(dates.cadence) }, { status: 409 })
    if (e instanceof PeriodRefusedError) return NextResponse.json({ error: e.message }, { status: e.status })
    if (e instanceof PlanClosedError) return NextResponse.json({ error: PLAN_CLOSED }, { status: 409 })
    throw e
  }

  logAudit(agentPaid
    ? { action: AGENT_PAID_ACTION, entity: 'Transaction', entityId: txn.id, details: agentPaidAuditDetails({ agentName: agent.name, agentCode: agent.agentId, amount: rounded, customerName: `${customer.firstName} ${customer.lastName}`, planGoal: dates.goal, ref }), actorId: agent.id, actorName: agent.name }
    : { action: 'saving', entity: 'Transaction', entityId: txn.id, details: `₦${rounded} saving for ${customer.firstName} ${customer.lastName} (${ref}) via ${method ?? 'Cash'}`, actorId: agent.id, actorName: agent.name })

  // An agent paying into an online customer's plan must not unlock the agent's own registration reward.
  // A fee paid from savings holds the reward until it's covered, so the saving that finishes paying it tries again.
  if ((priorSavings === 0 || customer.registrationFeeOwed > 0) && !agentPaid) {
    creditRegistrationReward(customer).catch(() => {})
  }
  // Monthly award: the customer's first own saving counts for their agent (write-once, so later savings change nothing).
  if (!agentPaid) onFirstSaving(customer)
  // Referral bonus: the first saving of a referred customer pays whoever referred them (idempotent; nightly catch-up).
  creditReferralBonus(prisma, customer.id).catch(() => {})

  return NextResponse.json({ transaction: txn })
}
