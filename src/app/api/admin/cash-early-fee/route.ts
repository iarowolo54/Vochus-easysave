import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { verifyApprovalPin } from '@/lib/approval-pin'
import { prisma } from '@/lib/prisma'
import { CASH_EARLY_FEE_KEY, getCashEarlyFee, parseCashEarlyFee } from '@/lib/cash-early-fee'

export async function GET() {
  const guard = await requirePermission('commission', 'view')
  if (!guard.ok) return guard.response
  return NextResponse.json({ fee: await getCashEarlyFee(prisma) }, { headers: { 'Cache-Control': 'no-store' } })
}

/** Set the cash early redemption fee. It applies to every cash redemption requested from now on. */
export async function POST(req: NextRequest) {
  const guard = await requirePermission('commission', 'manage')
  if (!guard.ok) return guard.response
  const body: unknown = await req.json().catch(() => null)
  const parsed = parseCashEarlyFee(body)
  if (!parsed.ok) return NextResponse.json({ error: 'Check the highlighted fields.', errors: parsed.errors }, { status: 400 })
  // This decides what is taken from customers' savings, so a change needs the approver's PIN, like commission rates.
  const pin = body && typeof body === 'object' ? (body as { pin?: unknown }).pin : undefined
  if (!pin) return NextResponse.json({ error: 'Approval PIN required' }, { status: 400 })
  const pinCheck = await verifyApprovalPin(guard.session, pin)
  if (!pinCheck.ok) return pinCheck.response

  const before = await getCashEarlyFee(prisma)
  const v = parsed.value
  const value = JSON.stringify(v)
  await prisma.$transaction([
    prisma.platformSetting.upsert({ where: { key: CASH_EARLY_FEE_KEY }, create: { key: CASH_EARLY_FEE_KEY, value }, update: { value } }),
    prisma.auditLog.create({ data: {
      action: 'cash_early_fee_changed', entity: 'PlatformSetting', entityId: CASH_EARLY_FEE_KEY,
      actorType: guard.actor.type, actorId: guard.actor.id, actorName: guard.actor.name,
      details: `Cash early redemption fee changed: ${before.pct}% → ${v.pct}%, agent’s share ${before.agentSharePct}% → ${v.agentSharePct}%`,
    } }),
  ])
  return NextResponse.json({ fee: v })
}
