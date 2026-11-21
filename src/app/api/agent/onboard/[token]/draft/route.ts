import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sanitizeDraft } from '@/lib/agent-onboard-draft'

// Saves the invited agent's progress so the invite link resumes it in any browser (see agent-onboard-draft.ts).
// No IP limit: the 64-hex invite token is the key, and the shared IP limiter would spend password-reset budget.
export async function PUT(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }) }
  const parsed = sanitizeDraft(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  // Conditional write: only a live, unfinished invite takes a draft.
  const saved = await prisma.agentInvite.updateMany({
    where: { token, status: 'Pending', expiresAt: { gte: new Date() } },
    data: { draft: JSON.stringify(parsed.draft) },
  })
  if (saved.count !== 1) return NextResponse.json({ error: 'Invalid or expired invite' }, { status: 404 })
  return NextResponse.json({ saved: true })
}
