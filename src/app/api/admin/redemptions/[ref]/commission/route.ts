import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { payoutCommission } from '@/lib/payout-commission'

/** The platform fee and agent's commission behind one completed payout, for its details sheet. Read-only. */
export async function GET(_req: Request, context: { params: Promise<{ ref: string }> }) {
  const guard = await requirePermission('redemptions', 'view')
  if (!guard.ok) return guard.response
  const { ref } = await context.params
  const out = await payoutCommission(prisma, ref)
  if (!out) return NextResponse.json({ error: 'Payout not found' }, { status: 404 })
  return NextResponse.json(out)
}
