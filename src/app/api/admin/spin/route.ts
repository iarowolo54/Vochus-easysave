import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { STARTER_WHEEL, isOpen, parseSpinSettings } from '@/lib/spin'
import { getSpinSettings, getWheel, poolState, saveSpinSettings } from '@/lib/spin-play'

/** Rewards → Spin & Win: settings, pool, wheel and totals. */
export async function GET() {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response
  const [settings, wheel, pool, byStatus, agent] = await Promise.all([
    getSpinSettings(prisma),
    getWheel(prisma),
    poolState(prisma),
    prisma.spinPlay.groupBy({ by: ['status'], _count: true }),
    getSpinSettings(prisma).then(s => prisma.agent.findFirst({ where: { agentId: s.houseAgentCode }, select: { name: true, status: true } })),
  ])
  const count = (st: string) => byStatus.find(b => b.status === st)?._count ?? 0
  const plays = byStatus.reduce((t, b) => t + b._count, 0)
  return NextResponse.json({
    settings,
    houseAgent: agent,
    // A wheel that was never set starts from the client's demo wheel, unsaved.
    wheel: wheel.length ? wheel : STARTER_WHEEL.map((s, i) => ({ id: `new-${i}`, ...s })),
    wheelSaved: wheel.length > 0,
    pool,
    open: isOpen(settings, wheel, pool.free),
    totals: { plays, won: count('Won') + count('Held') + count('Claimed') + count('Expired'), held: count('Held'), claimed: count('Claimed'), expired: count('Expired') },
  })
}

export async function PUT(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response
  const parsed = parseSpinSettings(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const agent = await prisma.agent.findFirst({ where: { agentId: parsed.value.houseAgentCode }, select: { status: true } })
  if (!agent) return NextResponse.json({ error: `There is no agent ${parsed.value.houseAgentCode}.` }, { status: 400 })
  if (agent.status !== 'Active') return NextResponse.json({ error: `${parsed.value.houseAgentCode} isn’t active. Choose an active agent.` }, { status: 400 })
  if (parsed.value.enabled) {
    const [wheel, pool] = await Promise.all([getWheel(prisma), poolState(prisma)])
    if (!isOpen(parsed.value, wheel, pool.free)) {
      return NextResponse.json({ error: 'Save a wheel and add enough to the pool for at least one prize before turning it on.' }, { status: 400 })
    }
  }
  await saveSpinSettings(prisma, parsed.value, guard.actor)
  return NextResponse.json({ settings: parsed.value })
}
