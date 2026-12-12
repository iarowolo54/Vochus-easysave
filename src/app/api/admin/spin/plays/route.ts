import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'

const STATUSES = ['Lost', 'Again', 'Won', 'Held', 'Claimed', 'Expired'] as const
const PAGE = 25

/** Every spin, newest first. ?status=Won|Held|… filters; ?page=1… */
export async function GET(req: NextRequest) {
  const guard = await requirePermission('rewards', 'view')
  if (!guard.ok) return guard.response
  const sp = req.nextUrl.searchParams
  const status = STATUSES.find(s => s === sp.get('status'))
  const page = Math.max(1, Math.floor(Number(sp.get('page')) || 1))
  const where = status ? { status } : {}
  const [rows, total] = await Promise.all([
    prisma.spinPlay.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE, take: PAGE,
      select: { id: true, label: true, kind: true, amount: true, status: true, email: true, heldUntil: true, claimedAt: true, customerId: true, createdAt: true },
    }),
    prisma.spinPlay.count({ where }),
  ])
  const ids = rows.flatMap(r => (r.customerId ? [r.customerId] : []))
  const customers = ids.length ? await prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, customerId: true, firstName: true, lastName: true } }) : []
  const byId = new Map(customers.map(c => [c.id, c]))
  return NextResponse.json({
    rows: rows.map(({ customerId, ...r }) => ({ ...r, customer: customerId ? byId.get(customerId) ?? null : null })),
    total, page, pageSize: PAGE,
  })
}
