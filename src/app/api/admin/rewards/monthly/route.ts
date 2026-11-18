// Super admin: the monthly award's settings, this month's leaderboard, bonuses paid and past Agents of the Month.
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { getAwardSettings, reconcileAwards, saveAwardSettings } from '@/lib/agent-award'
import { periodOf, periodRange, validateAwardSettings } from '@/lib/agent-award-rules'

export async function GET() {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response

  const period = periodOf(new Date())
  const { start, end } = periodRange(period)
  const [settings, groups, awards, winners] = await Promise.all([
    getAwardSettings(prisma),
    prisma.customer.groupBy({
      by: ['firstSavedAgentId'],
      where: { firstSavedAgentId: { not: null }, firstSavedAt: { gte: start, lt: end } },
      _count: { _all: true },
      orderBy: { _count: { firstSavedAgentId: 'desc' } },
      take: 50,
    }),
    prisma.agentMonthlyAward.findMany({
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, period: true, amount: true, customersCounted: true, createdAt: true, agent: { select: { name: true, agentId: true } } },
    }),
    // No picture columns here: they're served one at a time by winners/[period]/[file].
    prisma.monthlyWinner.findMany({
      orderBy: { period: 'desc' }, take: 24,
      select: { period: true, customersCounted: true, emailedAt: true, emailNote: true, generatedAt: true, regeneratedCount: true, agent: { select: { name: true, agentId: true, location: true } } },
    }),
  ])
  const ids = groups.map(g => g.firstSavedAgentId as string)
  const [agents, paid, drawn] = await Promise.all([
    prisma.agent.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, agentId: true } }),
    prisma.agentMonthlyAward.findMany({ where: { period, agentId: { in: ids } }, select: { agentId: true } }),
    prisma.monthlyWinner.findMany({ where: { period: { in: winners.map(w => w.period) }, flyerJpg: { not: null } }, select: { period: true } }),
  ])
  const byId = new Map(agents.map(a => [a.id, a]))
  const paidSet = new Set(paid.map(p => p.agentId))
  const drawnSet = new Set(drawn.map(d => d.period))

  return NextResponse.json({
    settings,
    period,
    leaderboard: groups.flatMap(g => {
      const a = byId.get(g.firstSavedAgentId as string)
      return a ? [{ agentId: a.id, agentCode: a.agentId, name: a.name, counted: g._count._all, awarded: paidSet.has(a.id) }] : []
    }),
    awards,
    winners: winners.map(w => ({ ...w, hasPictures: drawnSet.has(w.period) })),
  })
}

export async function PUT(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response

  const v = validateAwardSettings(await req.json().catch(() => null))
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  const settings = await saveAwardSettings(prisma, v.value, { id: guard.actor.id ?? '', name: guard.actor.name })
  // A lower target or a switch-on pays anyone already there straight away.
  const { paid } = await reconcileAwards(prisma).catch(() => ({ paid: 0 }))
  return NextResponse.json({ settings, paid })
}
