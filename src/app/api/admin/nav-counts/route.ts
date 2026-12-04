import { NextResponse } from 'next/server'
import { actorPermissions, requireAdminArea } from '@/lib/admin-guard'
import { prisma } from '@/lib/prisma'
import { navCounts, visibleCountKeys } from '@/lib/nav-counts'

export const dynamic = 'force-dynamic'

/** Sidebar counts: how many things wait on staff, only for the pages this person may view. Read-only. */
export async function GET() {
  const guard = await requireAdminArea()
  if (!guard.ok) return guard.response
  const keys = visibleCountKeys(await actorPermissions(guard.actor))
  return NextResponse.json(await navCounts(prisma, keys), { headers: { 'Cache-Control': 'no-store' } })
}
