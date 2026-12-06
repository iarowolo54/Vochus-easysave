import { NextRequest, NextResponse } from 'next/server'
import { genTxnRef } from '@/lib/ref'
import { AGENT_PAID_ACTION, agentPaidAuditDetails } from '@/lib/agent-payment'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { insufficientResponse, InsufficientFundsError, money } from '@/lib/wallet-guard'
import { debitAgentBalance } from '@/lib/wallet-debit'
import { creditRegistrationReward } from '@/lib/reward'
import { onFirstSaving } from '@/lib/agent-award'
import { isFlexible } from '@/lib/flexible-savings'
import { notifications, notify } from '@/lib/notifications'
import { BULK_NOTE_PREFIX } from '@/lib/notification-sweep'
import { depositDayInPlan, outsidePlanMessage, planHasEnded, PLAN_ENDED } from '@/lib/plan-credit'
import { selectActivePlan, hasSavingOnDay, ALREADY_SAVED_TODAY } from '@/lib/saving-plan'
import { creditOpenPlan, hasOpenRedemption, PLAN_CLOSED, PlanClosedError, SAVING_BLOCKED } from '@/lib/redemption-balance'
import { chargingKeys, checkBulkSelection, liveSlots } from '@/lib/bulk-savings'
import { isEligiblePlan, perSlotAmount } from '@/lib/catchup'
import { depositFeeOps } from '@/lib/commission-ledger'
import { takeRegistrationFee } from '@/lib/registration-fee'
import { isCashPeriodPlan, periodUnit, stampFor, type CashPeriod } from '@/lib/cash-periods'
import { loadCashPeriods } from '@/lib/cash-periods-db'
import type { Agent, Customer, SavingsPlan } from '@prisma/client'
import { photoBlockedResponse, photoSaveBlock } from '@/lib/photo-deadline'
import { creditReferralBonus } from '@/lib/referral-bonus'

class DaysTakenError extends Error {}
class AlreadySavedError extends Error {}
/** A cash week or month that can't be bought as picked. */
class PeriodPickError extends Error {
  constructor(message: string, readonly status: 400 | 409) { super(message) }
}

/** The calendar an agent picks from on an online plan. Offline plans use paid-dates, as they always have. */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const agent = await prisma.agent.findFirst({ where: { agentId: (session.user as { agentId?: string }).agentId }, select: { id: true } })
  if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })

  const planId = req.nextUrl.searchParams.get('planId')
  if (!planId) return NextResponse.json({ error: 'planId required' }, { status: 400 })

  // Own-the-data: only a plan belonging to one of this agent's customers.
  const plan = await prisma.savingsPlan.findFirst({ where: { id: planId, customer: { agentId: agent.id } } })
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 })
  const now = new Date()
  // Weekly and monthly cash plans are bought by the whole week or month, at what's left in each.
  if (isCashPeriodPlan(plan)) {
    const periods = await loadCashPeriods(prisma, plan, now)
    return NextResponse.json({
      online: false,
      wholePeriods: true,
      unit: periodUnit(plan.cadence),
      eligible: plan.maturityDate.getTime() > now.getTime(),
      periods: periods.map(({ key, lastKey, index, price, paid, left, state }) => ({ key, lastKey, index, price, paid, left, state })),
    })
  }
  if (plan.source !== 'self') return NextResponse.json({ online: false })

  const slots = await liveSlots(prisma, plan, now)
  return NextResponse.json({
    online: true,
    eligible: isEligiblePlan(plan) && plan.maturityDate.getTime() > now.getTime(),
    weekly: plan.cadence === 'weekly',
    perSlot: money(perSlotAmount(plan)),
    slots: slots.map(s => ({ key: s.key, state: s.state })),
  })
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const agent = await prisma.agent.findFirst({ where: { agentId: session.user.agentId } })
  if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })

  const body = await req.json()
  const { customerId, dates: rawDates, method, planId } = body

  if (!customerId || !Array.isArray(rawDates) || rawDates.length < 1 || rawDates.length > 90) {
    return NextResponse.json({ error: 'Invalid input: provide 1–90 dates' }, { status: 400 })
  }

  // Each date must be a real yyyy-mm-dd and appear once, or one request could record the same day twice.
  // A real day survives a round trip (2026-02-31 would roll over to March, so it is refused).
  const validDay = (k: unknown) => {
    if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return false
    const [y, m, d] = k.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === k
  }
  if (!rawDates.every(validDay) || new Set(rawDates).size !== rawDates.length) {
    return NextResponse.json({ error: 'Invalid input: each date must be a real day, listed once' }, { status: 400 })
  }

  const customer = await prisma.customer.findFirst({ where: { id: customerId, agentId: agent.id } })
  if (!customer) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
  {
    const blocked = await photoSaveBlock(prisma, customer.id, 'agent')
    if (blocked) return photoBlockedResponse(blocked)
  }

  // Explicit plan selection — see transactions/saving for the rationale.
  const selected = await selectActivePlan(prisma, customer.id, planId)
  if ('error' in selected) {
    if (selected.error === 'none') return NextResponse.json({ error: 'This customer has no plan open for saving. If their plan has ended, roll it over or start a new plan.' }, { status: 400 })
    if (selected.error === 'not_found') return NextResponse.json({ error: 'Plan not found for this customer' }, { status: 404 })
    return NextResponse.json({ error: 'This customer has more than one active plan — choose which plan to save into' }, { status: 400 })
  }
  const plan = await prisma.savingsPlan.findUnique({ where: { id: selected.plan.id } })
  if (!plan) return NextResponse.json({ error: 'No active savings plan' }, { status: 400 })
  if (isFlexible(plan.cadence)) return NextResponse.json({ error: 'Flexible plans don’t use set days. Record one deposit of any amount instead.' }, { status: 400 })
  if (planHasEnded(plan)) return NextResponse.json({ error: PLAN_ENDED }, { status: 409 })
  if (await hasOpenRedemption(prisma, plan.id)) return NextResponse.json({ error: SAVING_BLOCKED }, { status: 409 })

  // A cash weekly or monthly plan: the dates are the first days of the weeks or months being paid.
  if (isCashPeriodPlan(plan)) return savePeriods(agent, customer, plan, rawDates as string[], method)

  // Online plans follow the same rules as the customer's own Bulk Savings: WAT slot keys, a week costs 7 days,
  // and the days bought are recorded so auto-debit skips them. Offline plans stay per date, stamped with that date.
  const online = plan.source === 'self'
  if (online) {
    const keys = rawDates.filter((k: unknown): k is string => typeof k === 'string')
    const check = await checkBulkSelection(prisma, plan, keys.length === rawDates.length ? keys : [], new Date(), { kind: 'agent' })
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status })
  }

  const numDays = rawDates.length
  const dailyAmt = online ? money(perSlotAmount(plan)) : money(plan.dailyAmount)
  const totalAmt = money(dailyAmt * numDays)

  const priorSavings = await prisma.transaction.count({ where: { customerId: customer.id, type: 'saving' } })

  const dates = (rawDates as string[]).map(s => new Date(s + 'T12:00:00'))
  // Random, not a running count: a count repeats an existing ref once any transaction is deleted. The batch is its first day.
  const refs = rawDates.map(() => genTxnRef('TXN'))
  const batchRef = refs[0]
  // Offline days are stamped with their own date, so each must be a day the plan runs (never past its end).
  if (!online && dates.some(d => !depositDayInPlan(plan, d))) return NextResponse.json({ error: outsidePlanMessage(plan) }, { status: 400 })

  let results: Awaited<ReturnType<typeof prisma.transaction.create>>[]
  try {
    results = await prisma.$transaction(async (tx) => {
      // Inside the write, so a charge that started since the check above is seen before any money moves.
      if (online) {
        const charging = await chargingKeys(tx, plan)
        if (rawDates.some((k: string) => charging.has(k))) throw new DaysTakenError()
      }
      // Offline days are stamped per date: refuse any day this plan already has a saving for.
      if (!online) {
        for (const d of dates) if (await hasSavingOnDay(tx, plan.id, d)) throw new AlreadySavedError()
      }
      // Atomically debit the agent's wallet (conditional decrement) so two
      // concurrent bulk saves can't overdraw it below zero.
      const debited = await debitAgentBalance(tx, agent.id, 'walletBalance', totalAmt)
      if (!debited) throw new InsufficientFundsError('Agent wallet', agent.walletBalance, totalAmt)

      const txns: Awaited<ReturnType<typeof prisma.transaction.create>>[] = []
      let feeSum = 0
      for (let i = 0; i < dates.length; i++) {
        const walletAfter = money(agent.walletBalance - dailyAmt * (i + 1))
        const ref = refs[i]
        // The platform fee comes out of the earliest days first, one deposit at a time, so a daily plan's one day a month comes from that month's first day.
        const fee = await depositFeeOps(tx, { planId: plan.id, agentId: agent.id, customerId: customer.id, amount: dailyAmt, ref, day: online ? new Date() : dates[i] })
        feeSum += fee
        const created = await tx.transaction.create({
          data: {
            ref,
            agentId: agent.id,
            customerId: customer.id,
            planId: plan.id,
            type: 'saving',
            amount: dailyAmt,
            method: method ?? 'Cash',
            status: 'Done',
            walletAfter,
            feeTaken: fee,
            // One batch, one notification: the nightly safety net reads this to know these days belong together.
            note: `${BULK_NOTE_PREFIX}${batchRef}`,
            // An agent paying into an online customer's plan is always recorded as the agent's payment.
            ...(online ? { paidByAgentId: agent.id } : {}),
            // SR-3: online (self) plans ignore client dates; createdAt defaults to now.
            ...(online ? {} : { createdAt: dates[i] }),
          },
        })
        txns.push(created)
        if (online) {
          const coversKey = rawDates[i] as string
          const row = await tx.planDayCoverage.upsert({
            where: { savingsPlanId_coversKey: { savingsPlanId: plan.id, coversKey } },
            create: { savingsPlanId: plan.id, coversKey, ref: created.ref },
            update: {},
          })
          // Paid for since the check above. Nothing has left the wallet yet, so refuse rather than overlap.
          if (row.ref !== created.ref) throw new DaysTakenError()
        }
      }
      // A registration fee owed from savings comes out of the batch after the platform fees.
      const reg = await takeRegistrationFee(tx, { customerId: customer.id, agentId: agent.id, planId: plan.id, available: money(totalAmt - feeSum), ref: batchRef })

      // notify: savingsReceived
      await creditOpenPlan(tx, plan.id, money(totalAmt - feeSum - reg))
      // One notification for the whole batch (keyed on its first saving), not one per day.
      await notify(tx, notifications.savingsReceived({
        ref: batchRef, customerId: customer.id, agentId: agent.id, customerName: `${customer.firstName} ${customer.lastName}`,
        planGoal: plan.goal, amount: totalAmt, fee: feeSum, registrationFee: reg, onlineTransfer: false, paidByAgent: online ? agent.name : null,
      }))
      return txns
    })
  } catch (e) {
    if (e instanceof InsufficientFundsError) return insufficientResponse(e)
    if (e instanceof PlanClosedError) return NextResponse.json({ error: PLAN_CLOSED }, { status: 409 })
    if (e instanceof AlreadySavedError) return NextResponse.json({ error: ALREADY_SAVED_TODAY }, { status: 409 })
    if (e instanceof DaysTakenError) return NextResponse.json({ error: 'One of these days has just been paid for or is being charged. Check the calendar and try again' }, { status: 409 })
    throw e
  }

  const firstTxn = results[0] as Awaited<ReturnType<typeof prisma.transaction.create>>

  logAudit({
    action: online ? AGENT_PAID_ACTION : 'bulk_saving',
    entity: 'Transaction',
    entityId: firstTxn.id,
    details: online
      ? agentPaidAuditDetails({ agentName: agent.name, agentCode: agent.agentId, amount: totalAmt, customerName: `${customer.firstName} ${customer.lastName}`, planGoal: plan.goal, ref: batchRef, days: numDays })
      : `Bulk ₦${dailyAmt} × ${numDays} days = ₦${totalAmt} for ${customer.firstName} ${customer.lastName} via ${method ?? 'Cash'}`,
    actorId: agent.id,
    actorName: agent.name,
  })

  // An agent paying into an online customer's plan must not unlock the agent's own registration reward.
  // A fee paid from savings holds the reward until it's covered, so the saving that finishes paying it tries again.
  if ((priorSavings === 0 || customer.registrationFeeOwed > 0) && !online) {
    creditRegistrationReward(customer).catch(() => {})
  }
  // Monthly award: the customer's first own saving counts for their agent (write-once).
  if (!online) onFirstSaving(customer)
  // Referral bonus: the first saving of a referred customer pays whoever referred them (idempotent; nightly catch-up).
  creditReferralBonus(prisma, customer.id).catch(() => {})

  return NextResponse.json({ transactions: results.slice(0, numDays), total: totalAmt, days: numDays, count: numDays })
}

/**
 * Bulk Savings on a weekly or monthly cash plan: each week or month picked is paid up to its full amount, so a
 * part-paid one costs only what's left. One saving per period, stamped inside it (see stampFor). The amounts are
 * worked out inside the write from what's recorded, never taken from the client.
 */
async function savePeriods(agent: Agent, customer: Customer, plan: SavingsPlan, keys: string[], method: unknown) {
  const now = new Date()
  const unit = periodUnit(plan.cadence)
  const paidIn = typeof method === 'string' && method ? method : 'Cash'
  const customerName = `${customer.firstName} ${customer.lastName}`
  const priorSavings = await prisma.transaction.count({ where: { customerId: customer.id, type: 'saving' } })
  const refs = keys.map(() => genTxnRef('TXN'))
  const batchRef = refs[0]

  let total = 0
  let results: Awaited<ReturnType<typeof prisma.transaction.create>>[]
  try {
    results = await prisma.$transaction(async (tx) => {
      const periods = await loadCashPeriods(tx, plan, now)
      const picked: CashPeriod[] = []
      for (const k of keys) {
        const p = periods.find(x => x.key === k)
        if (!p) throw new PeriodPickError(`Pick whole ${unit}s from the list.`, 400)
        if (p.left === 0) throw new PeriodPickError(`One of these ${unit}s is already paid in full. Check the list and try again.`, 409)
        picked.push(p)
      }
      picked.sort((a, b) => a.key.localeCompare(b.key))
      total = money(picked.reduce((t, p) => t + p.left, 0))

      // Atomically debit the agent's wallet (conditional decrement), so two bulk saves can't overdraw it.
      const debited = await debitAgentBalance(tx, agent.id, 'walletBalance', total)
      if (!debited) throw new InsufficientFundsError('Agent wallet', agent.walletBalance, total)

      const txns: Awaited<ReturnType<typeof prisma.transaction.create>>[] = []
      let spent = 0
      let feeSum = 0
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i]
        const ref = refs[i]
        const stamp = stampFor(p, now)
        spent = money(spent + p.left)
        const fee = await depositFeeOps(tx, { planId: plan.id, agentId: agent.id, customerId: customer.id, amount: p.left, ref, day: stamp })
        feeSum = money(feeSum + fee)
        txns.push(await tx.transaction.create({
          data: {
            ref,
            agentId: agent.id,
            customerId: customer.id,
            planId: plan.id,
            type: 'saving',
            amount: p.left,
            method: paidIn,
            status: 'Done',
            walletAfter: money(agent.walletBalance - spent),
            feeTaken: fee,
            // One batch, one notification: the nightly safety net reads this to know these savings belong together.
            note: `${BULK_NOTE_PREFIX}${batchRef}`,
            createdAt: stamp,
          },
        }))
      }
      // A registration fee owed from savings comes out of the batch after the platform fees.
      const reg = await takeRegistrationFee(tx, { customerId: customer.id, agentId: agent.id, planId: plan.id, available: money(total - feeSum), ref: batchRef })

      // notify: savingsReceived
      await creditOpenPlan(tx, plan.id, money(total - feeSum - reg))
      await notify(tx, notifications.savingsReceived({
        ref: batchRef, customerId: customer.id, agentId: agent.id, customerName,
        planGoal: plan.goal, amount: total, fee: feeSum, registrationFee: reg, onlineTransfer: false, paidByAgent: null,
      }))
      return txns
    })
  } catch (e) {
    if (e instanceof InsufficientFundsError) return insufficientResponse(e)
    if (e instanceof PlanClosedError) return NextResponse.json({ error: PLAN_CLOSED }, { status: 409 })
    if (e instanceof PeriodPickError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }

  logAudit({
    action: 'bulk_saving',
    entity: 'Transaction',
    entityId: results[0].id,
    details: `Bulk ${results.length} ${unit}${results.length === 1 ? '' : 's'} = ₦${total} (${results.map(r => `₦${r.amount}`).join(' + ')}) for ${customerName} via ${paidIn}`,
    actorId: agent.id,
    actorName: agent.name,
  })
  // A fee paid from savings holds the reward until it's covered, so the saving that finishes paying it tries again.
  if (priorSavings === 0 || customer.registrationFeeOwed > 0) creditRegistrationReward(customer).catch(() => {})
  onFirstSaving(customer)
  // Referral bonus: the first saving of a referred customer pays whoever referred them (idempotent; nightly catch-up).
  creditReferralBonus(prisma, customer.id).catch(() => {})

  return NextResponse.json({ transactions: results, total, days: results.length, count: results.length })
}
