import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { decideBonusWithdrawal } from '@/lib/bonus-wallet'

/** Mark a bonus withdrawal Paid (staff sent the transfer) or Rejected (with a reason; the money goes back). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('redemptions', 'manage')
  if (!guard.ok) return guard.response
  const body = (await req.json().catch(() => null)) as { decision?: unknown; note?: unknown } | null
  const decision = body?.decision === 'Paid' || body?.decision === 'Rejected' ? body.decision : null
  if (!decision) return NextResponse.json({ error: 'Choose Paid or Rejected.' }, { status: 400 })
  const r = await decideBonusWithdrawal(prisma, {
    id: (await params).id, decision, note: typeof body?.note === 'string' ? body.note : '',
    admin: { id: guard.actor.id, name: guard.actor.name, type: guard.actor.type },
  })
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status })
}
