import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { sendMail } from '@/lib/mail'
import { normalizeEmail } from '@/lib/email'
import { normalizePhone } from '@/lib/phone'
import { findIdentityConflict } from '@/lib/identity'
import { identityConflictResponse } from '@/lib/identity-response'
import { findReferrer } from '@/lib/referral'
import { maskTarget } from '@/lib/unlock-otp'
import { referralInviteEmail } from '@/lib/referral-invite-email'
import { requireAgent } from '@/app/api/customers/requests/_agent'

const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * Enrol → Online saver (only offered with a referral code, owner's rule 2026-12-05): the agent types the person's
 * name, phone and email; they get an email link and finish signing up themselves (password, email check, photo).
 * The referral is attached to that sign-up and checked again when they finish.
 */
export async function POST(req: NextRequest) {
  const guard = await requireAgent()
  if (!guard.ok) return guard.response
  const { agent } = guard

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const firstName = text(body?.firstName), lastName = text(body?.lastName)
  const phone = normalizePhone(text(body?.phone, 20))
  const email = normalizeEmail(text(body?.email, 120))
  if (!firstName || !lastName) return NextResponse.json({ error: 'Enter their first and last name.' }, { status: 400 })
  if (!/^0\d{10}$/.test(phone)) return NextResponse.json({ error: 'Phone must be 11 digits starting with 0.', field: 'phone' }, { status: 400 })
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return NextResponse.json({ error: 'Enter a valid email address.', field: 'email' }, { status: 400 })
  if (!text(body?.referralCode)) return NextResponse.json({ error: 'Enter the customer’s referral code.', field: 'referralCode' }, { status: 400 })

  const found = await findReferrer(prisma, body?.referralCode, { agentId: agent.id, newPhone: phone })
  if (!found.ok) return NextResponse.json({ error: found.error, field: 'referralCode' }, { status: 400 })

  const conflict = await findIdentityConflict(prisma, { phone, email })
  if (conflict) return identityConflictResponse(conflict)

  const base = process.env.NEXTAUTH_URL?.replace(/\/$/, '')
  if (!base) return NextResponse.json({ error: 'Sign-up links can’t be sent right now. Please tell the office.' }, { status: 503 })

  const token = randomBytes(16).toString('hex')
  const invite = await prisma.customerInvite.create({
    data: { token, agentId: agent.id, firstName, lastName, phone, email, referrerId: found.referrer.id },
    select: { id: true },
  })
  const link = `${base}/customer/enroll?ref=${token}&aid=${encodeURIComponent(agent.agentId)}`

  try {
    await sendMail({ to: email, ...referralInviteEmail({ firstName, agentName: agent.name, referrerFirstName: found.referrer.firstName, link }) })
  } catch {
    return NextResponse.json({ error: 'We couldn’t send the email. Check the address and try again.' }, { status: 502 })
  }

  logAudit({
    action: 'referral_invite_sent', entity: 'CustomerInvite', entityId: invite.id, actorId: agent.id, actorName: agent.name,
    details: `Online sign-up link sent to ${firstName} ${lastName}, referred by ${found.referrer.firstName} ${found.referrer.lastName}`,
  })
  return NextResponse.json({ ok: true, sentTo: maskTarget('email', email) })
}
