import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { cronAuthorized as authorized } from '@/lib/cron-auth'
import { PAYSTACK_ENABLED } from '@/lib/paystack-off'
import { accruedInterestForPlan } from '@/lib/savings-interest-plan'
import { runDueAutoDebits, reconcileProcessingAttempts } from '@/lib/auto-debit-run'
import { sendWeeklySummaries } from '@/lib/weekly-summary-run'
import { isSummaryDay } from '@/lib/summary-day'
import { getFundingMode } from '@/lib/funding-mode'
import { runNotificationSweep } from '@/lib/notification-sweep'
import { payMissedReferralBonuses } from '@/lib/referral-bonus'
import { releaseExpiredHolds } from '@/lib/spin-play'
import { reconcileAwards } from '@/lib/agent-award'
import { settleMonthEnd } from '@/lib/agent-award-winner'
import { writeSnapshot, checkDrift } from '@/lib/reports/funds'
import { logAudit } from '@/lib/audit'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  let accrued = 0
  let failed = 0

  // Pass 1: persist accrued interest for active online plans.
  const plans = await prisma.savingsPlan.findMany({
    where: { status: 'Active', source: 'self' },
    select: { id: true, source: true, startDate: true, maturityDate: true },
  })
  for (const plan of plans) {
    try {
      const interestAccrued = await accruedInterestForPlan(prisma, plan, now)
      await prisma.savingsPlan.update({ where: { id: plan.id }, data: { interestAccrued } })
      accrued++
    } catch (err) {
      // One failing plan must not halt the batch; log id + message only (never secrets/payloads).
      failed++
      console.error('[cron/daily] accrual failed', plan.id, err instanceof Error ? err.message : 'unknown')
    }
  }

  // Pass 2: fire due auto-debits. Pass 3: settle/fail stuck 'processing' charges.
  let charged = 0
  let skipped = 0
  let debitFailed = 0
  let pending = 0
  let settled = 0
  // No new card charges while Paystack is closed (src/lib/paystack-off.ts).
  // Card charges only while Paystack is on AND super admin has customers on card (Payouts & top-ups).
  if (PAYSTACK_ENABLED && (await getFundingMode(prisma)).customer === 'card') try {
    const run = await runDueAutoDebits(prisma, now)
    charged = run.charged
    skipped = run.skipped
    debitFailed = run.failed
    pending = run.pending
  } catch (err) {
    console.error('[cron/daily] auto-debit run failed', err instanceof Error ? err.message : 'unknown')
  }
  // Settling a charge that was already started stays on: it only looks up its outcome, and a stuck one must not hold days forever.
  try {
    const rec = await reconcileProcessingAttempts(prisma, now)
    settled = rec.settled
  } catch (err) {
    console.error('[cron/daily] auto-debit reconcile failed', err instanceof Error ? err.message : 'unknown')
  }

  // Pass 4 (Fridays only): weekly savings summaries by email/SMS.
  let emailed = 0
  let smsed = 0
  let summarySkipped = 0
  let summaryFailed = 0
  if (isSummaryDay(now)) {
    try {
      const s = await sendWeeklySummaries(prisma, now)
      emailed = s.emailed
      smsed = s.smsed
      summarySkipped = s.skipped
      summaryFailed = s.failed
    } catch (err) {
      console.error('[cron/daily] weekly summary failed', err instanceof Error ? err.message : 'unknown')
    }
  }

  // Pass 5: monthly award — pay anyone at this month's target that a live path missed (or after the target was lowered),
  // then, once a month is over, record its Agent of the Month and send the pictures. Both are no-ops when already done,
  // so a missed night catches up on the next one.
  let awardsPaid = 0
  let winner: string | null = null
  try {
    awardsPaid = (await reconcileAwards(prisma, now)).paid
  } catch (err) {
    console.error('[cron/daily] monthly award failed', err instanceof Error ? err.message : 'unknown')
  }
  try {
    winner = (await settleMonthEnd(prisma, now)).winner
  } catch (err) {
    console.error('[cron/daily] agent of the month failed', err instanceof Error ? err.message : 'unknown')
  }

  // Pass 5a: referral bonuses a live path missed (it runs after every saving; this only catches failures).
  let referralBonusesCaughtUp = 0
  try {
    referralBonusesCaughtUp = await payMissedReferralBonuses(prisma, now)
    if (referralBonusesCaughtUp > 0) {
      await logAudit({ action: 'referral_bonuses_caught_up', entity: 'ReferralBonus', details: `The nightly run paid ${referralBonusesCaughtUp} referral bonus${referralBonusesCaughtUp === 1 ? '' : 'es'} a live saving path had missed`, actorType: 'system', actorName: 'System' })
    }
  } catch (err) {
    console.error('[cron/daily] referral bonus catch-up failed', err instanceof Error ? err.message : 'unknown')
  }

  // Pass 5a2: Spin & Win prizes not claimed in time go back into the prize pool (each release is audited on its own).
  let spinHoldsReleased = 0
  try {
    spinHoldsReleased = await releaseExpiredHolds(prisma, now)
  } catch (err) {
    console.error('[cron/daily] spin & win release failed', err instanceof Error ? err.message : 'unknown')
  }

  // Pass 5b: funds held at the end of yesterday, for the business reports; then check an older day's rebuild still
  // matches what was saved, so drift in the rebuild shows up in the audit log instead of in a report.
  let fundsSnapshot: string | null = null
  try {
    const snap = await writeSnapshot(prisma, now)
    fundsSnapshot = snap.day
    const d = await checkDrift(prisma, now)
    if (d && d.drift > 1) {
      await logAudit({ action: 'funds_rebuild_drift', entity: 'report', entityId: d.day, details: `Rebuilt funds held for ${d.day} differ from the snapshot by ₦${d.drift}`, actorType: 'system', actorName: 'System' })
    }
  } catch (err) {
    console.error('[cron/daily] funds snapshot failed', err instanceof Error ? err.message : 'unknown')
  }

  // Pass 6: in-app notifications — the safety net (fills any a live path missed, and says so) and the date-based notices.
  let notesBackfilled = 0
  let notesScheduled = 0
  try {
    const n = await runNotificationSweep(prisma, now)
    notesBackfilled = n.backfilled
    notesScheduled = n.scheduled
  } catch (err) {
    console.error('[cron/daily] notification sweep failed', err instanceof Error ? err.message : 'unknown')
  }

  return NextResponse.json({ accrued, failed, charged, skipped, debitFailed, pending, settled, emailed, smsed, summarySkipped, summaryFailed, notesBackfilled, notesScheduled, awardsPaid, winner, fundsSnapshot, referralBonusesCaughtUp, spinHoldsReleased })
}
