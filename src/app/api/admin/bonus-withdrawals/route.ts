import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'

const STATUSES = ['Pending', 'Paid', 'Rejected'] as const

/** Customers' referral bonus withdrawals to a bank. Staff pay them by hand, then mark them paid or reject them. */
export async function GET(req: NextRequest) {
  const guard = await requirePermission('redemptions', 'view')
  if (!guard.ok) return guard.response
  const want = new URL(req.url).searchParams.get('status')
  const status = STATUSES.find(s => s === want) ?? 'Pending'
  const rows = await prisma.bonusWithdrawal.findMany({
    where: { status },
    orderBy: { requestedAt: status === 'Pending' ? 'asc' : 'desc' },
    take: 200,
    select: {
      id: true, ref: true, amount: true, bankName: true, accountNumber: true, accountName: true, status: true, adminNote: true, requestedAt: true, decidedAt: true, decidedBy: true,
      customer: { select: { firstName: true, lastName: true, customerId: true, phone: true } },
    },
  })
  return NextResponse.json({ status, rows })
}
