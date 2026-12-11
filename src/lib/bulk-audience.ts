// Who a bulk send goes to, on which channel, and with what text
// (docs/superpowers/specs/2026-12-07-bulk-messages-design.md). The admin's request is narrowed here; the audience is
// always worked out on the server from these filters, never taken from the browser.
import type { Prisma, PrismaClient } from '@prisma/client'
import { ensureReferralCode } from '@/lib/referral-code'
import { smsPages } from '@/lib/sms-pages'
import { fillPlaceholders, usesReferralCode } from '@/lib/bulk-text'
import { isNigerianPhone } from '@/lib/phone'
import type { WhereFilter } from '@/lib/residence'

export type Group = 'cash' | 'online' | 'agents'
export type BulkFilters = {
  groups: Group[]
  agentIds: string[]
  states: string[]
  lgas: string[]
  status: 'active' | 'notActive' | 'any'
  noSavingDays: number | null
  pickedCustomerIds: string[]
  pickedAgentIds: string[]
  /** Where the chosen groups live. Missing on sends saved before Dec 2026: everywhere. Hand-picked people always count. */
  where?: WhereFilter
}
export type ChannelMode = 'usual' | 'sms' | 'email' | 'both'
export type Channel = 'sms' | 'email'
export type BulkTexts = { smsText: string | null; emailSubject: string | null; emailBody: string | null }
export type BulkRequest = { filters: BulkFilters; channelMode: ChannelMode; scheduledAt: Date | null; idemKey: string } & BulkTexts

import { EMAIL_BODY_MAX, MAX_AHEAD_MS, MIN_AHEAD_MS, SMS_MAX, SUBJECT_MAX } from '@/lib/bulk-limits'
export { EMAIL_BODY_MAX, MAX_AHEAD_MS, MIN_AHEAD_MS, SMS_MAX, SUBJECT_MAX }
const GROUPS: readonly Group[] = ['cash', 'online', 'agents']
const MODES: readonly ChannelMode[] = ['usual', 'sms', 'email', 'both']
const IDS_MAX = 2000

const strList = (v: unknown, max = IDS_MAX): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(x => x.trim()))].slice(0, max) : []
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Whether a send with these filters and mode can use each channel; texts are required only for those. */
function channelsInUse(f: BulkFilters, mode: ChannelMode): { sms: boolean; email: boolean } {
  if (mode === 'sms') return { sms: true, email: false }
  if (mode === 'email') return { sms: false, email: true }
  if (mode === 'both') return { sms: true, email: true }
  // usual: online customers can get email; anyone hand-picked might be online; people abroad may have a number we can't text
  return { sms: true, email: f.groups.includes('online') || f.pickedCustomerIds.length > 0 || f.where === 'abroad' }
}

export function parseBulkRequest(raw: unknown, now: Date): { ok: true; value: BulkRequest } | { ok: false; errors: Record<string, string> } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const errors: Record<string, string> = {}

  const groups = strList(b.groups).filter((g): g is Group => (GROUPS as readonly string[]).includes(g))
  const status = b.status === 'notActive' || b.status === 'any' ? b.status : 'active'
  const days = b.noSavingDays === null || b.noSavingDays === undefined || b.noSavingDays === '' ? null : Number(b.noSavingDays)
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) errors.noSavingDays = 'Enter a number of days from 1 to 365.'
  const filters: BulkFilters = {
    groups,
    agentIds: strList(b.agentIds),
    // states and LGAs are Nigerian, so they mean nothing for a send to people abroad
    states: b.where === 'abroad' ? [] : strList(b.states, 50),
    lgas: b.where === 'abroad' ? [] : strList(b.lgas, 200),
    status,
    noSavingDays: days !== null && Number.isInteger(days) ? days : null,
    pickedCustomerIds: strList(b.pickedCustomerIds),
    pickedAgentIds: strList(b.pickedAgentIds),
    where: b.where === 'nigeria' || b.where === 'abroad' ? b.where : 'all',
  }
  if (!groups.length && !filters.pickedCustomerIds.length && !filters.pickedAgentIds.length) errors.groups = 'Choose who to send to.'

  const channelMode = (MODES as readonly unknown[]).includes(b.channelMode) ? (b.channelMode as ChannelMode) : null
  if (!channelMode) errors.channelMode = 'Choose how to send it.'
  const use = channelsInUse(filters, channelMode ?? 'usual')

  const smsText = text(b.smsText)
  const emailSubject = text(b.emailSubject)
  const emailBody = text(b.emailBody)
  if (use.sms && !smsText) errors.smsText = 'Write the text message.'
  if (smsText.length > SMS_MAX) errors.smsText = `Keep the text message under ${SMS_MAX} characters.`
  if (use.email && !emailSubject) errors.emailSubject = 'Write the email subject.'
  if (emailSubject.length > SUBJECT_MAX) errors.emailSubject = `Keep the subject under ${SUBJECT_MAX} characters.`
  if (/[\r\n]/.test(emailSubject)) errors.emailSubject = 'Keep the subject on one line.'
  else if (/\{[^}]*\}/.test(emailSubject)) errors.emailSubject = 'Names and codes can go in the email itself, not the subject.'
  if (use.email && !emailBody) errors.emailBody = 'Write the email.'
  if (emailBody.length > EMAIL_BODY_MAX) errors.emailBody = `Keep the email under ${EMAIL_BODY_MAX} characters.`

  let scheduledAt: Date | null = null
  if (b.scheduledAt !== null && b.scheduledAt !== undefined && b.scheduledAt !== '') {
    const at = typeof b.scheduledAt === 'string' ? new Date(b.scheduledAt) : null
    const ahead = at ? at.getTime() - now.getTime() : NaN
    if (!at || Number.isNaN(ahead)) errors.scheduledAt = 'Choose a date and time.'
    else if (ahead < MIN_AHEAD_MS) errors.scheduledAt = 'Choose a time at least 5 minutes from now.'
    else if (ahead > MAX_AHEAD_MS) errors.scheduledAt = 'Choose a time within the next 30 days.'
    else scheduledAt = at
  }

  const idemKey = typeof b.idemKey === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.idemKey) ? b.idemKey : ''
  if (!idemKey) errors.idemKey = 'Refresh the page and try again.'

  if (Object.keys(errors).length || !channelMode) return { ok: false, errors }
  return {
    ok: true,
    value: {
      filters, channelMode, scheduledAt, idemKey,
      smsText: use.sms ? smsText : null,
      emailSubject: use.email ? emailSubject : null,
      emailBody: use.email ? emailBody : null,
    },
  }
}

export type Person = { kind: 'customer' | 'agent'; type?: string; phone: string | null; email: string | null; emailConfirmed: boolean }

/** Text messages only reach Nigerian numbers (the gateway refuses the rest), so a number from abroad can't be texted. */
export function canText(phone: string | null): boolean {
  return !!phone && isNigerianPhone(normalizePhone(phone))
}

/**
 * The channels one person gets. Usual = the app's existing rule; the admin can override it for the whole send.
 * emailWritten: this send has an email, so someone who can't be texted (a number from abroad) gets that instead.
 */
export function channelsFor(p: Person, mode: ChannelMode, emailWritten = false): Channel[] {
  const canSms = canText(p.phone)
  const canEmail = !!p.email?.trim() && p.emailConfirmed
  if (mode === 'sms') return canSms ? ['sms'] : []
  if (mode === 'email') return canEmail ? ['email'] : []
  if (mode === 'both') return [...(canSms ? ['sms' as const] : []), ...(canEmail ? ['email' as const] : [])]
  if (p.kind === 'customer' && p.type === 'online' && canEmail) return ['email']
  if (canSms) return ['sms']
  return emailWritten && canEmail ? ['email'] : []
}

export { fillPlaceholders, usesReferralCode }

export type Draft = {
  kind: 'customer' | 'agent'
  personId: string
  displayId: string
  name: string
  channel: Channel
  to: string
  body: string
  pages: number
}
export type SkipReason = 'no phone' | 'number outside Nigeria' | 'no confirmed email' | 'duplicate number' | 'duplicate email'
export type Skipped = { reason: SkipReason; name: string; displayId: string }

export function estimate(recipients: Draft[], pricePerPage: number) {
  const sms = recipients.filter(r => r.channel === 'sms')
  const smsPagesTotal = sms.reduce((s, r) => s + r.pages, 0)
  return {
    people: new Set(recipients.map(r => `${r.kind}:${r.personId}`)).size,
    sms: sms.length,
    email: recipients.length - sms.length,
    smsPages: smsPagesTotal,
    cost: Math.round(smsPagesTotal * pricePerPage * 100) / 100,
  }
}

const PLACEHOLDER_CODE = 'XXXXXX' // a code is always 6 characters; used to estimate before codes exist

function customerWhere(f: BulkFilters, now: Date): Prisma.CustomerWhereInput | null {
  const types = f.groups.flatMap(g => (g === 'cash' ? ['offline'] : g === 'online' ? ['online'] : []))
  const or: Prisma.CustomerWhereInput[] = []
  if (types.length) {
    const and: Prisma.CustomerWhereInput[] = [{ type: { in: types } }]
    if (f.agentIds.length) and.push({ agentId: { in: f.agentIds } })
    if (f.states.length) and.push({ state: { in: f.states } })
    if (f.lgas.length) and.push({ lga: { in: f.lgas } })
    if (f.where === 'nigeria') and.push({ country: 'NG' })
    if (f.where === 'abroad') and.push({ country: { not: 'NG' } })
    if (f.status === 'active') and.push({ status: 'Active' })
    if (f.status === 'notActive') and.push({ status: { not: 'Active' } })
    if (f.noSavingDays) {
      const since = new Date(now.getTime() - f.noSavingDays * 86_400_000)
      and.push({ transactions: { none: { type: { in: ['saving', 'registration_savings'] }, createdAt: { gte: since } } } })
    }
    or.push({ AND: and })
  }
  if (f.pickedCustomerIds.length) or.push({ id: { in: f.pickedCustomerIds } })
  if (!or.length) return null
  // a customer who became an agent is closed and kept only as history
  return { AND: [{ status: { not: 'Converted' } }, { OR: or }] }
}

function agentWhere(f: BulkFilters): Prisma.AgentWhereInput | null {
  const or: Prisma.AgentWhereInput[] = []
  if (f.groups.includes('agents')) {
    const and: Prisma.AgentWhereInput[] = []
    if (f.agentIds.length) and.push({ id: { in: f.agentIds } })
    if (f.status === 'active') and.push({ status: 'Active' })
    if (f.status === 'notActive') and.push({ status: { not: 'Active' } })
    if (f.where === 'nigeria') and.push({ country: 'NG' })
    if (f.where === 'abroad') and.push({ country: { not: 'NG' } })
    or.push({ AND: and })
  }
  if (f.pickedAgentIds.length) or.push({ id: { in: f.pickedAgentIds } })
  return or.length ? { OR: or } : null
}

/** One Nigerian mobile number in one form (0803…), so +234/234/no-zero versions of it count as the same number. */
export function normalizePhone(raw: string): string {
  const d = raw.replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('234')) return `0${d.slice(3)}`
  if (d.length === 10 && /^[789]/.test(d)) return `0${d}`
  return d
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? ''

/**
 * The people a send reaches now, one Draft per person per channel, with the final text.
 * assignCodes: give a referral code to any customer without one (only when the text uses {referral code});
 * false for a preview, which estimates a missing code as 6 characters and writes nothing.
 */
export async function resolveAudience(
  client: PrismaClient,
  f: BulkFilters,
  mode: ChannelMode,
  texts: BulkTexts,
  opts: { assignCodes: boolean; now?: Date },
): Promise<{ recipients: Draft[]; skipped: Skipped[] }> {
  const now = opts.now ?? new Date()
  const people: (Person & { personId: string; displayId: string; name: string; firstName: string; referralCode: string | null })[] = []

  const cw = customerWhere(f, now)
  if (cw) {
    const rows = await client.customer.findMany({
      where: cw,
      select: { id: true, customerId: true, firstName: true, lastName: true, phone: true, email: true, emailVerifiedAt: true, type: true, referralCode: true },
      orderBy: { createdAt: 'asc' },
    })
    for (const c of rows) people.push({
      kind: 'customer', type: c.type, phone: c.phone, email: c.email, emailConfirmed: !!c.emailVerifiedAt,
      personId: c.id, displayId: c.customerId, name: `${c.firstName} ${c.lastName}`.trim(), firstName: c.firstName.trim(), referralCode: c.referralCode,
    })
  }
  const aw = agentWhere(f)
  if (aw) {
    const rows = await client.agent.findMany({
      where: aw,
      select: { id: true, agentId: true, name: true, phone: true, email: true, emailVerified: true },
      orderBy: { createdAt: 'asc' },
    })
    for (const a of rows) people.push({
      kind: 'agent', phone: a.phone, email: a.email, emailConfirmed: a.emailVerified,
      personId: a.id, displayId: a.agentId, name: a.name, firstName: firstWord(a.name), referralCode: null,
    })
  }

  const wantsCode = usesReferralCode(texts.smsText) || usesReferralCode(texts.emailSubject) || usesReferralCode(texts.emailBody)
  const recipients: Draft[] = []
  const skipped: Skipped[] = []
  const seen = { sms: new Set<string>(), email: new Set<string>() }

  const emailWritten = !!texts.emailBody
  for (const p of people) {
    const chans = channelsFor(p, mode, emailWritten)
    if (!chans.length) {
      const reason: SkipReason = mode === 'email' ? 'no confirmed email' : p.phone?.trim() && !canText(p.phone) ? 'number outside Nigeria' : 'no phone'
      skipped.push({ reason, name: p.name, displayId: p.displayId })
      continue
    }
    let code = p.referralCode
    if (p.kind === 'customer' && wantsCode && !code) code = opts.assignCodes ? await ensureReferralCode(client, p.personId) : PLACEHOLDER_CODE
    const fill = (t: string) => fillPlaceholders(t, { firstName: p.firstName, referralCode: p.kind === 'customer' ? code : null })
    for (const channel of chans) {
      const to = channel === 'sms' ? normalizePhone(p.phone!) : p.email!.trim().toLowerCase()
      if (seen[channel].has(to)) {
        skipped.push({ reason: channel === 'sms' ? 'duplicate number' : 'duplicate email', name: p.name, displayId: p.displayId })
        continue
      }
      seen[channel].add(to)
      const body = channel === 'sms' ? fill(texts.smsText ?? '') : fill(texts.emailBody ?? '')
      recipients.push({
        kind: p.kind, personId: p.personId, displayId: p.displayId, name: p.name, channel, to, body,
        pages: channel === 'sms' ? smsPages(body).pages : 0,
      })
    }
  }
  return { recipients, skipped }
}
