// Agent monthly award: database side (docs/superpowers/specs/2026-11-18-agent-monthly-award-design.md).
// A customer counts for an agent in the Lagos month of their first saving they made themselves (Customer.firstSavedAt,
// stamped write-once by recordFirstSaving). Each bonus level reached pays into commissionBalance what it adds over the
// level below, once per agent per month per level (the AgentMonthlyAward unique key stops a double pay), so a month totals
// the top level's bonus. Pure rules live in agent-award-rules.ts.
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { notifications, notify } from '@/lib/notifications'
import {
  AWARD_SETTINGS_KEY, awardDecision, parseAwardSettings, periodOf, periodRange, reconcilePeriods, tierTopUp, tiersReached,
  type AwardDecision, type AwardSettings, type EditableAwardSettings,
} from '@/lib/agent-award-rules'

type Db = PrismaClient | Prisma.TransactionClient

export async function getAwardSettings(client: Db): Promise<AwardSettings> {
  const row = await client.platformSetting.findUnique({ where: { key: AWARD_SETTINGS_KEY } })
  return parseAwardSettings(row?.value ?? null)
}

/** Saves the super admin's settings. The first time the award is turned on, that month becomes its go-live month. */
export async function saveAwardSettings(client: PrismaClient, v: EditableAwardSettings, actor: { id: string; name: string }, now = new Date()): Promise<AwardSettings> {
  const before = await getAwardSettings(client)
  const next: AwardSettings = { ...v, enabledFrom: before.enabledFrom ?? (v.enabled ? periodOf(now) : null) }
  await client.platformSetting.upsert({
    where: { key: AWARD_SETTINGS_KEY },
    create: { key: AWARD_SETTINGS_KEY, value: JSON.stringify(next) },
    update: { value: JSON.stringify(next) },
  })
  logAudit({
    action: 'agent_award_settings', entity: 'PlatformSetting', entityId: AWARD_SETTINGS_KEY, actorType: 'admin', actorId: actor.id, actorName: actor.name,
    details: `Monthly award ${next.enabled ? 'on' : 'off'}: ${next.tiers.map(t => `${t.customers} customers → ₦${t.amount.toLocaleString()}`).join(', ')}; Agent of the Month minimum ${next.winnerMin}`,
  })
  return next
}

/** Stamps the customer's first own saving. Write-once: returns false if it was already stamped. */
export async function recordFirstSaving(client: Db, f: { customerId: string; agentId: string; at: Date }): Promise<boolean> {
  const r = await client.customer.updateMany({
    where: { id: f.customerId, firstSavedAt: null },
    data: { firstSavedAt: f.at, firstSavedAgentId: f.agentId },
  })
  return r.count === 1
}

export async function countFirstSavers(client: Db, agentId: string, period: string): Promise<number> {
  const { start, end } = periodRange(period)
  return client.customer.count({ where: { firstSavedAgentId: agentId, firstSavedAt: { gte: start, lt: end } } })
}

/** Pays every bonus level the agent has reached this month and not yet been paid. Safe to call any number of times. */
export async function evaluateAward(client: PrismaClient, agentId: string, now = new Date()): Promise<'paid' | 'already' | AwardDecision> {
  const settings = await getAwardSettings(client)
  if (!settings.enabled) return 'disabled'
  const period = periodOf(now)
  const [counted, agent] = await Promise.all([
    countFirstSavers(client, agentId, period),
    client.agent.findUnique({ where: { id: agentId }, select: { status: true, name: true, agentId: true } }),
  ])
  if (!agent) return 'agent-inactive'
  const decision = awardDecision({ settings, period, counted, agentStatus: agent.status })
  if (decision !== 'pay') return decision
  const reached = tiersReached(settings.tiers, counted)
  const done = new Set((await client.agentMonthlyAward.findMany({ where: { agentId, period }, select: { tier: true } })).map(a => a.tier))
  let paid = 0
  for (let tier = 1; tier <= reached; tier++) {
    if (done.has(tier)) continue
    const level = settings.tiers[tier - 1]
    const amount = tierTopUp(settings.tiers, tier)
    try {
      const award = await client.$transaction(async tx => {
        // notify: monthlyAwardPaid
        const a = await tx.agentMonthlyAward.create({
          data: { agentId, period, tier, customersCounted: counted, requiredSnapshot: level.customers, amount },
        })
        await tx.agent.update({ where: { id: agentId }, data: { commissionBalance: { increment: amount } } })
        await notify(tx, notifications.monthlyAwardPaid({ awardId: a.id, agentId, amount: a.amount, count: counted, period }))
        return a
      })
      paid++
      logAudit({
        action: 'agent_monthly_award', entity: 'AgentMonthlyAward', entityId: award.id, actorType: 'system', actorName: 'Monthly award', actorId: agentId,
        details: `${agent.name} (${agent.agentId}) reached bonus level ${tier} (${level.customers} customers; ${counted} so far) in ${period} — ₦${award.amount.toLocaleString()} added to commission`,
      })
    } catch (e) {
      // Another request paid this level first.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue
      throw e
    }
  }
  return paid > 0 ? 'paid' : 'already'
}

/** The bonus an agent has been paid for a month, all levels together. */
export async function monthBonusTotal(client: Db, agentId: string, period: string): Promise<number> {
  const r = await client.agentMonthlyAward.aggregate({ where: { agentId, period }, _sum: { amount: true } })
  return r._sum.amount ?? 0
}

/** Nightly: pays everyone at the target that a live path missed (or after the target was lowered). Looks at last
 *  month as well as this one, so a bonus missed on a month's last evening is still paid the next night. */
export async function reconcileAwards(client: PrismaClient, now = new Date()): Promise<{ paid: number }> {
  const settings = await getAwardSettings(client)
  if (!settings.enabled) return { paid: 0 }
  let paid = 0
  for (const period of reconcilePeriods(now)) {
    const { start, end } = periodRange(period)
    const groups = await client.customer.groupBy({
      by: ['firstSavedAgentId'],
      where: { firstSavedAgentId: { not: null }, firstSavedAt: { gte: start, lt: end } },
      _count: { _all: true },
    })
    const due = groups.filter(g => g.firstSavedAgentId && tiersReached(settings.tiers, g._count._all) > 0)
    const paidLevels = await client.agentMonthlyAward.groupBy({ by: ['agentId'], where: { period, agentId: { in: due.map(g => g.firstSavedAgentId as string) } }, _count: { _all: true } })
    const levelsPaid = new Map(paidLevels.map(p => [p.agentId, p._count._all]))
    for (const g of due) {
      const agentId = g.firstSavedAgentId as string
      if ((levelsPaid.get(agentId) ?? 0) >= tiersReached(settings.tiers, g._count._all)) continue
      // Any instant inside the period makes evaluateAward judge that month.
      const r = await evaluateAward(client, agentId, start)
      if (r === 'paid') paid++
      if (r === 'agent-inactive') {
        logAudit({ action: 'agent_award_blocked', entity: 'Agent', entityId: agentId, actorType: 'system', actorName: 'Monthly award', details: `Reached the ${period} target but the agent isn't active — no bonus paid` })
      }
    }
  }
  return { paid }
}

/**
 * Called right after a saving the customer made themselves (not one the agent paid in). Never throws. A customer still
 * owing their registration fee from savings isn't counted yet; the saving that finishes paying it counts them.
 */
export function onFirstSaving(customer: { id: string; agentId: string }, at: Date = new Date()): void {
  prisma.customer.findUnique({ where: { id: customer.id }, select: { registrationFeeOwed: true } })
    .then(c => ((c?.registrationFeeOwed ?? 0) > 0 ? false : recordFirstSaving(prisma, { customerId: customer.id, agentId: customer.agentId, at })))
    .then(first => (first ? evaluateAward(prisma, customer.agentId, at) : null))
    .catch(err => console.error('[agent-award] first saving', err instanceof Error ? err.message : 'unknown'))
}
