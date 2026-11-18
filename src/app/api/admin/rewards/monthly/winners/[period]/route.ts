// Super admin: redraw a month's Agent of the Month pictures, or email them to the agent again.
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { emailWinner, renderWinnerArt } from '@/lib/agent-award-winner'

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/

export async function POST(req: NextRequest, context: { params: Promise<{ period: string }> }) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response

  const { period } = await context.params
  if (!PERIOD_RE.test(period)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null
  const action = body?.action
  if (action !== 'regenerate' && action !== 'email') return NextResponse.json({ error: 'Say regenerate or email.' }, { status: 400 })
  const exists = await prisma.monthlyWinner.findUnique({ where: { period }, select: { period: true } })
  if (!exists) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const audit = (details: string) => logAudit({ action: `agent_of_the_month_${action}`, entity: 'MonthlyWinner', entityId: period, actorType: 'admin', actorId: guard.actor.id, actorName: guard.actor.name, details })
  if (action === 'regenerate') {
    try {
      await renderWinnerArt(prisma, period)
    } catch (err) {
      console.error('[admin/rewards/monthly] regenerate failed', err instanceof Error ? err.message : 'unknown')
      return NextResponse.json({ error: 'The pictures could not be drawn. Try again.' }, { status: 500 })
    }
    await audit(`Redrew the Agent of the Month pictures for ${period}`)
    return NextResponse.json({ ok: true })
  }
  const result = await emailWinner(prisma, period)
  await audit(`Emailed the Agent of the Month pictures for ${period}: ${result}`)
  return NextResponse.json({ result })
}
