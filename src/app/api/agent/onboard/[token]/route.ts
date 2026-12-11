import { NextRequest, NextResponse } from 'next/server'
import { canonicalPhone, getCountries } from '@/lib/phone'
import { countryName, MAX_CITY } from '@/lib/residence'
import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { logAudit } from '@/lib/audit'
import { validatePhoto } from '@/lib/photo'
import { findIdentityConflict } from '@/lib/identity'
import { identityConflictResponse } from '@/lib/identity-response'
import { findConfirmedEmail, parseDraft, resumeStep } from '@/lib/agent-onboard-draft'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const invite = await prisma.agentInvite.findUnique({ where: { token } })
  if (!invite) return NextResponse.json({ error: 'Invalid invite link' }, { status: 404 })
  if (invite.status === 'Completed') return NextResponse.json({ error: 'This invite has already been used' }, { status: 410 })
  if (invite.expiresAt < new Date()) return NextResponse.json({ error: 'This invite link has expired' }, { status: 410 })
  // Progress saved from any browser, so tapping the email's button again carries on where they left off.
  const emailVerified = !!(await findConfirmedEmail(prisma, invite.email))
  const codePending = !emailVerified && !!(await prisma.emailOTP.findFirst({
    where: { email: invite.email, verified: false, expiresAt: { gte: new Date() } }, select: { id: true },
  }))
  const saved = parseDraft(invite.draft)
  const draft = saved && { ...saved, step: resumeStep(saved, emailVerified) }
  return NextResponse.json({ email: invite.email, emailVerified, codePending, draft })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const invite = await prisma.agentInvite.findUnique({ where: { token } })
  if (!invite) return NextResponse.json({ error: 'Invalid invite link' }, { status: 404 })
  if (invite.status === 'Completed') return NextResponse.json({ error: 'Already completed' }, { status: 410 })
  if (invite.expiresAt < new Date()) return NextResponse.json({ error: 'Invite expired' }, { status: 410 })

  const body = await req.json()
  const { firstName, lastName, phone: rawPhone, dob, gender, state, lga, country: rawCountry, city: rawCity, address, bvn, nin, nokName, nokPhone: rawNokPhone, photoUrl, requiredDocs, password } = body

  if (!firstName || !lastName || !rawPhone || !address || !nokName || !rawNokPhone || !password) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }
  // One stored form per number (0… for Nigeria, +CC… elsewhere) so sign-in and duplicate checks match exactly.
  const phone = canonicalPhone(String(rawPhone))
  if (!phone) return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400 })
  const nokPhone = canonicalPhone(String(rawNokPhone))
  if (!nokPhone) return NextResponse.json({ error: 'Enter a valid phone number for your next of kin.' }, { status: 400 })
  if (nokPhone === phone) return NextResponse.json({ error: 'Use a different number from your own for your next of kin.' }, { status: 400 })
  // Where they live: Nigeria keeps the state (+ optional area); anywhere else a town or city. Missing = Nigeria.
  const country = typeof rawCountry === 'string' && rawCountry.trim() ? rawCountry.trim().toUpperCase() : 'NG'
  if (!(getCountries() as string[]).includes(country)) return NextResponse.json({ error: 'Choose the country you live in.' }, { status: 400 })
  const city = typeof rawCity === 'string' ? rawCity.trim().replace(/\s+/g, ' ') : ''
  if (country === 'NG' && !state) return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  if (country !== 'NG' && !city) return NextResponse.json({ error: 'Enter your town or city.' }, { status: 400 })
  if (city.length > MAX_CITY) return NextResponse.json({ error: 'Town or city is too long.' }, { status: 400 })
  const location = country === 'NG' ? `${state}${lga ? ', ' + lga : ''}` : `${city}, ${countryName(country)}`
  if (gender !== 'Male' && gender !== 'Female') {
    return NextResponse.json({ error: 'Please select your gender' }, { status: 400 })
  }
  const dobDate = typeof dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00Z`) : null
  if (!dobDate || Number.isNaN(dobDate.getTime()) || dobDate.getTime() > Date.now()) {
    return NextResponse.json({ error: 'Please pick your date of birth' }, { status: 400 })
  }
  const photoCheck = validatePhoto(photoUrl)
  if (!photoCheck.ok) return NextResponse.json({ error: photoCheck.error }, { status: 400 })

  // Email must have been verified recently. The browser check alone is not enough.
  const verifiedOtp = await findConfirmedEmail(prisma, invite.email)
  if (!verifiedOtp) return NextResponse.json({ error: 'Confirm your email first' }, { status: 400 })

  const conflict = await findIdentityConflict(prisma, { phone, email: invite.email })
  if (conflict) return identityConflictResponse(conflict)

  const hashed = await bcrypt.hash(password, 10)

  // Generate a unique agentId by finding the current max and retrying on conflict
  let agent
  for (let attempt = 0; attempt < 5; attempt++) {
    const allAgents = await prisma.agent.findMany({ select: { agentId: true } })
    const maxNum = allAgents.reduce((max, a) => {
      const n = parseInt(a.agentId.replace('AGT-', ''), 10)
      return isNaN(n) ? max : Math.max(max, n)
    }, 0)
    const nextNum = maxNum + 1 + attempt
    const agentId = `AGT-${String(nextNum).padStart(5, '0')}`
    try {
      agent = await prisma.agent.create({
        data: {
          agentId,
          name: `${firstName} ${lastName}`.trim(),
          phone, email: invite.email,
          location, country,
          address, dob: dob || null, gender: gender || null,
          bvn: bvn || null, nin: nin || null,
          nokName, nokPhone,
          photoUrl: photoUrl || null,
          requiredDocs: JSON.stringify(Array.isArray(requiredDocs) ? requiredDocs : []),
          password: hashed,
          status: 'PendingActivation',
          emailVerified: true,
          walletBalance: 0,
        },
      })
      break
    } catch (e: any) {
      if (e?.code === 'P2002' && attempt < 4) continue
      throw e
    }
  }
  if (!agent) return NextResponse.json({ error: 'Failed to generate agent ID, please try again' }, { status: 500 })

  await prisma.agentInvite.update({
    where: { token },
    data: { status: 'Completed', draft: null },
  })
  await prisma.emailOTP.deleteMany({ where: { id: verifiedOtp.id } })

  logAudit({
    action: 'agent_registered',
    entity: 'Agent',
    entityId: agent.id,
    details: `New agent registered: ${agent.name} (${agent.agentId}) via invite`,
    actorType: 'agent',
    actorId: agent.id,
    actorName: agent.name,
  })

  return NextResponse.json({ agentId: agent.agentId, name: agent.name })
}
