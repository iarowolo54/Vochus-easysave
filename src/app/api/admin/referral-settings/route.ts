import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { getReferralSettings, parseReferralSettings, saveReferralSettings } from '@/lib/referral-settings'

/** Rewards → Referral bonus: the settings, what has been paid, and the latest bonuses. */
export async function GET() {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response

  const [settings, totals, recent] = await Promise.all([
    getReferralSettings(prisma),
    prisma.referralBonus.aggregate({ _sum: { amount: true }, _count: true }),
    prisma.referralBonus.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, amount: true, referrerType: true, createdAt: true,
        referrer: { select: { firstName: true, lastName: true, customerId: true } },
        referred: { select: { firstName: true, lastName: true, customerId: true } },
      },
    }),
  ])
  return NextResponse.json({
    settings: { on: settings.on, onlineAmount: settings.onlineAmount, cashAmount: settings.cashAmount, minSaving: settings.minSaving },
    totalAmount: totals._sum.amount ?? 0,
    totalCount: totals._count,
    recent,
  })
}

export async function PUT(req: NextRequest) {
  const guard = await requirePermission('rewards', 'manage')
  if (!guard.ok) return guard.response

  const body: unknown = await req.json().catch(() => null)
  const before = await getReferralSettings(prisma)
  const parsed = parseReferralSettings(body, before, new Date())
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const saved = await saveReferralSettings(prisma, parsed.value, before, guard.actor)
  return NextResponse.json({ settings: { on: saved.on, onlineAmount: saved.onlineAmount, cashAmount: saved.cashAmount, minSaving: saved.minSaving } })
}
