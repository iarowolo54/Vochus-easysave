// Agent of the Month: records the winner when a month ends, draws the flyer and certificate, and emails them.
// Kept apart from agent-award.ts so the saving routes never load the native image library.
import { Prisma, type PrismaClient } from '@prisma/client'
import { logAudit } from '@/lib/audit'
import { notifications, notify } from '@/lib/notifications'
import { sendMail } from '@/lib/mail'
import { noWinnerEmail, winnerEmail, WINNER_PICTURE_CID } from '@/lib/agent-award-email'
import { renderCertificate, renderFlyer, type ArtData } from '@/lib/award-art'
import { getAwardSettings } from '@/lib/agent-award'
import { periodOf, periodRange, pickWinner, previousPeriod } from '@/lib/agent-award-rules'

// ── Agent of the Month ────────────────────────────────────────────────────────────────────────────────────────────

const BRAND = 'Vochus Easy Save'
const fileSlug = (name: string) => name.trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'Agent'
export const winnerFileName = (kind: 'flyer' | 'certificate', name: string, period: string) =>
  kind === 'flyer' ? `Star-Achiever-Flyer-${fileSlug(name)}-${period}.jpg` : `Certificate-Star-Achiever-${fileSlug(name)}-${period}.jpg`

const issuedToday = (now: Date) => now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })

/** Draws (or redraws) the month's flyer and certificate from the current settings and the agent's current photo. */
export async function renderWinnerArt(client: PrismaClient, period: string, now = new Date()): Promise<void> {
  const w = await client.monthlyWinner.findUnique({
    where: { period },
    select: { customersCounted: true, generatedAt: true, agent: { select: { name: true, agentId: true, location: true, photoUrl: true } } },
  })
  if (!w) throw new Error(`No Agent of the Month for ${period}`)
  const had = await client.monthlyWinner.count({ where: { period, flyerJpg: { not: null } } })
  const settings = await getAwardSettings(client)
  const data: ArtData = {
    name: w.agent.name, agentCode: w.agent.agentId, location: w.agent.location, count: w.customersCounted, period, brand: BRAND,
    signatory: settings.signatoryName, email: settings.contactEmail, phone: settings.contactPhone,
    issued: issuedToday(had ? now : w.generatedAt), photo: w.agent.photoUrl, signature: settings.signatureImage,
  }
  const [flyer, cert] = await Promise.all([renderFlyer(data), renderCertificate(data)])
  await client.monthlyWinner.update({
    where: { period },
    data: { flyerJpg: flyer, certificateJpg: cert, ...(had ? { regeneratedCount: { increment: 1 } } : {}) },
  })
}

export type EmailWinnerResult = 'sent' | 'no-verified-email' | 'not-production' | 'no-pictures' | 'failed'

/** Emails the winner both pictures. Only to an agent email they have confirmed. */
export async function emailWinner(client: PrismaClient, period: string, now = new Date()): Promise<EmailWinnerResult> {
  const w = await client.monthlyWinner.findUnique({
    where: { period },
    select: { agentId: true, customersCounted: true, flyerJpg: true, certificateJpg: true, agent: { select: { name: true, email: true, emailVerified: true } } },
  })
  if (!w) throw new Error(`No Agent of the Month for ${period}`)
  // The only money is the monthly bonus they earned that same month (Agent of the Month itself pays nothing).
  const bonus = await client.agentMonthlyAward.findUnique({ where: { agentId_period: { agentId: w.agentId, period } }, select: { amount: true } })
  const note = async (emailNote: string | null, emailedAt: Date | null) => client.monthlyWinner.update({ where: { period }, data: { emailNote, emailedAt } })
  if (!w.flyerJpg || !w.certificateJpg) { await note('The pictures aren’t ready yet', null); return 'no-pictures' }
  if (!w.agent.email || !w.agent.emailVerified) { await note('The agent has no confirmed email', null); return 'no-verified-email' }
  // sendMail has no environment gate of its own.
  if (process.env.NODE_ENV !== 'production') { await note('Emails aren’t sent from the test system', null); return 'not-production' }
  try {
    await sendMail({
      to: w.agent.email,
      ...winnerEmail({ name: w.agent.name, period, count: w.customersCounted, bonusCredited: bonus?.amount ?? null }),
      attachments: [
        { filename: winnerFileName('flyer', w.agent.name, period), content: Buffer.from(w.flyerJpg), contentType: 'image/jpeg', cid: WINNER_PICTURE_CID },
        { filename: winnerFileName('certificate', w.agent.name, period), content: Buffer.from(w.certificateJpg), contentType: 'image/jpeg' },
      ],
    })
    await note(null, now)
    return 'sent'
  } catch (err) {
    console.error('[agent-award] winner email failed', err instanceof Error ? err.message : 'unknown')
    await note('Sending failed. Try Email again.', null)
    return 'failed'
  }
}

/** Daily: once last month is over, records its Agent of the Month, draws the pictures and emails them. Re-runs do nothing. */
export async function settleMonthEnd(client: PrismaClient, now = new Date()): Promise<{ period: string; winner: string | null }> {
  const period = previousPeriod(periodOf(now))
  const settings = await getAwardSettings(client)
  if (!settings.enabled || !settings.enabledFrom || period < settings.enabledFrom) return { period, winner: null }
  if (await client.monthlyWinner.findUnique({ where: { period }, select: { period: true } })) return { period, winner: null }
  const { start, end } = periodRange(period)
  const savers = await client.customer.findMany({
    where: { firstSavedAgentId: { not: null }, firstSavedAt: { gte: start, lt: end } },
    select: { firstSavedAgentId: true, firstSavedAt: true },
  })
  const byAgent = new Map<string, Date[]>()
  for (const s of savers) if (s.firstSavedAgentId && s.firstSavedAt) byAgent.set(s.firstSavedAgentId, [...(byAgent.get(s.firstSavedAgentId) ?? []), s.firstSavedAt])
  const pick = pickWinner([...byAgent].map(([agentId, firstSavedAt]) => ({ agentId, firstSavedAt })), settings.winnerMin)
  if (!pick) {
    await announceNoWinner(client, period, settings.winnerMin)
    return { period, winner: null }
  }
  try {
    await client.$transaction(async tx => {
      // notify: agentOfTheMonth
      await tx.monthlyWinner.create({ data: { period, agentId: pick.agentId, customersCounted: pick.count } })
      await notify(tx, notifications.agentOfTheMonth({ agentId: pick.agentId, period, count: pick.count }))
    })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { period, winner: null }
    throw e
  }
  logAudit({ action: 'agent_of_the_month', entity: 'MonthlyWinner', entityId: period, actorType: 'system', actorName: 'Monthly award', actorId: pick.agentId, details: `Agent of the Month for ${period}: ${pick.count} customers started saving` })
  try { await renderWinnerArt(client, period, now) } catch (err) { console.error('[agent-award] winner pictures failed', err instanceof Error ? err.message : 'unknown') }
  await emailWinner(client, period, now)
  return { period, winner: pick.agentId }
}

// ── No Agent of the Month ──────────────────────────────────────────────────────────────────────────────────────────

type AgentContact = { id: string; name: string; email: string | null; emailVerified: boolean; status: string }

/** Who hears that nobody won: active agents with an email they have confirmed. */
export function noWinnerRecipients<A extends AgentContact>(agents: A[]): (A & { email: string })[] {
  return agents.filter((a): a is A & { email: string } => a.status === 'Active' && a.emailVerified && !!a.email)
}

/** Marks a month's "no winner" news as sent, so the daily job tells agents once. */
export const noWinnerKey = (period: string) => `agentAward:noWinner:${period}`

/** Once per month with no Agent of the Month: emails every active agent. Best-effort per agent. */
export async function announceNoWinner(client: PrismaClient, period: string, winnerMin: number): Promise<{ sent: number; failed: number } | null> {
  try {
    await client.platformSetting.create({ data: { key: noWinnerKey(period), value: new Date().toISOString() } })
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null // already told
    throw e
  }
  const agents = noWinnerRecipients(await client.agent.findMany({ select: { id: true, name: true, email: true, emailVerified: true, status: true } }))
  let sent = 0, failed = 0
  // sendMail has no environment gate of its own.
  if (process.env.NODE_ENV === 'production') {
    for (const a of agents) {
      try {
        await sendMail({ to: a.email, ...noWinnerEmail({ name: a.name, period, winnerMin }) })
        sent++
      } catch (err) {
        failed++
        console.error('[agent-award] no-winner email failed', err instanceof Error ? err.message : 'unknown')
      }
    }
  }
  logAudit({ action: 'agent_of_the_month_none', entity: 'MonthlyWinner', entityId: period, actorType: 'system', actorName: 'Monthly award', details: `No Agent of the Month for ${period} (minimum ${winnerMin}). Emailed ${sent} of ${agents.length} agents${failed ? `, ${failed} failed` : ''}.` })
  return { sent, failed }
}
