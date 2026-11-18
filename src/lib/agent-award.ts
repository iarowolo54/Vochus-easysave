// Agent monthly award: database side (docs/superpowers/specs/2026-11-18-agent-monthly-award-design.md).
// A customer counts for an agent in the Lagos month of their first saving they made themselves (Customer.firstSavedAt,
// stamped write-once by recordFirstSaving). Reaching the target pays the bonus into commissionBalance once per agent per
// month; the AgentMonthlyAward unique key stops a double pay. Pure rules live in agent-award-rules.ts.
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { notifications, notify } from '@/lib/notifications'
import {
  AWARD_SETTINGS_KEY, awardDecision, parseAwardSettings, periodOf, periodRange, reconcilePeriods,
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
    details: `Monthly award ${next.enabled ? 'on' : 'off'}: ${next.requiredCustomers} customers → ₦${next.rewardAmount.toLocaleString()}; Agent of the Month minimum ${next.winnerMin}`,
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

/** Pays the agent's bonus for the current month if they've reached it. Safe to call any number of times. */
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
  try {
    const award = await client.$transaction(async tx => {
      // notify: monthlyAwardPaid
      const a = await tx.agentMonthlyAward.create({
        data: { agentId, period, customersCounted: counted, requiredSnapshot: settings.requiredCustomers, amount: settings.rewardAmount },
      })
      await tx.agent.update({ where: { id: agentId }, data: { commissionBalance: { increment: settings.rewardAmount } } })
      await notify(tx, notifications.monthlyAwardPaid({ awardId: a.id, agentId, amount: a.amount, count: counted, period }))
      return a
    })
    logAudit({
      action: 'agent_monthly_award', entity: 'AgentMonthlyAward', entityId: award.id, actorType: 'system', actorName: 'Monthly award', actorId: agentId,
      details: `${agent.name} (${agent.agentId}) reached ${counted} customers in ${period} — ₦${award.amount.toLocaleString()} bonus added to commission`,
    })
    return 'paid'
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'already'
    throw e
  }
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
    const due = groups.filter(g => g.firstSavedAgentId && g._count._all >= settings.requiredCustomers).map(g => g.firstSavedAgentId as string)
    const already = new Set((await client.agentMonthlyAward.findMany({ where: { period, agentId: { in: due } }, select: { agentId: true } })).map(a => a.agentId))
    for (const agentId of due) {
      if (already.has(agentId)) continue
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

/** Called right after a saving the customer made themselves (not one the agent paid in). Never throws. */
export function onFirstSaving(customer: { id: string; agentId: string }, at: Date = new Date()): void {
  recordFirstSaving(prisma, { customerId: customer.id, agentId: customer.agentId, at })
    .then(first => (first ? evaluateAward(prisma, customer.agentId, at) : null))
    .catch(err => console.error('[agent-award] first saving', err instanceof Error ? err.message : 'unknown'))
}
