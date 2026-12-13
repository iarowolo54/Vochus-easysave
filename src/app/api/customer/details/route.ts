import { NextRequest, NextResponse } from 'next/server'
import { getCustomerSession } from '@/lib/customer-auth'
import { prisma } from '@/lib/prisma'
import { validateCustomerDetails } from '@/lib/customer-details'

/**
 * A Spin & Win winner finishes their slim account before they start saving: address, date of birth, gender, where
 * they live, emergency contact, optional BVN and a live photo (the same rules as a full sign-up). Once given, saving
 * opens and this can't be used again: later changes go through their agent or the office, as for everyone else.
 */
export async function POST(req: NextRequest) {
  const session = await getCustomerSession()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const c = await prisma.customer.findUnique({
    where: { id: session.id },
    select: { id: true, customerId: true, firstName: true, lastName: true, phone: true, country: true, detailsPending: true },
  })
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!c.detailsPending) return NextResponse.json({ error: 'Your account is already finished.' }, { status: 409 })

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  const d = validateCustomerDetails({ ...body, country: body.country ?? c.country }, c.phone)
  if (!d.ok) return NextResponse.json({ error: d.error }, { status: 400 })

  const done = await prisma.$transaction(async tx => {
    // Conditional, so two taps can't both write: only the first one finishes the account.
    const r = await tx.customer.updateMany({ where: { id: c.id, detailsPending: true }, data: { ...d.value, detailsPending: false } })
    if (r.count !== 1) return false
    await tx.auditLog.create({
      data: {
        action: 'customer_details_completed', entity: 'Customer', entityId: c.id, actorType: 'customer', actorId: c.id,
        actorName: `${c.firstName} ${c.lastName}`,
        details: `${c.customerId} finished their account (Spin & Win sign-up): address, date of birth, gender, where they live, emergency contact and photo given`,
      },
    })
    return true
  })
  if (!done) return NextResponse.json({ error: 'Your account is already finished.' }, { status: 409 })
  return NextResponse.json({ ok: true })
}
