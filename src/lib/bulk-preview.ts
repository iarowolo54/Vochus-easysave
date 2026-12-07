// What the confirm screen shows, and the same checks the send makes before anything is stored.
import type { PrismaClient } from '@prisma/client'
import { estimate, resolveAudience, type BulkRequest, type Draft, type Skipped } from '@/lib/bulk-audience'
import { getBulkSettings } from '@/lib/bulk-message-settings'
import { bulkMessageEmail } from '@/lib/bulk-message-email'
import { isNight } from '@/lib/bulk-message-rules'
import { kudiBalance } from '@/lib/kudisms-balance'
import { smsPages, unicodeCulprits } from '@/lib/sms-pages'

export type BulkPreview = {
  estimate: ReturnType<typeof estimate>
  pricePerPage: number
  skipped: Skipped[]
  sample: { name: string | null; sms: string | null; emailSubject: string | null; emailHtml: string | null }
  sms: { chars: number; pages: number; unicode: boolean; culprits: string[]; morePagesFor: number } | null
  balance: number | null
  balanceShort: boolean
  emailOverLimit: boolean
  emailDailyLimit: number
  nightWarning: boolean
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? ''

export async function buildPreview(
  db: PrismaClient,
  req: BulkRequest,
  now: Date,
  opts: { assignCodes: boolean; balance?: () => Promise<number | null> } = { assignCodes: false },
): Promise<BulkPreview & { recipients: Draft[] }> {
  const settings = await getBulkSettings(db)
  const { recipients, skipped } = await resolveAudience(db, req.filters, req.channelMode, req, { assignCodes: opts.assignCodes, now })
  const est = estimate(recipients, settings.smsPricePerPage)
  const balance = est.smsPages ? await (opts.balance ?? kudiBalance)() : null

  const smsRows = recipients.filter(r => r.channel === 'sms')
  const emailRow = recipients.find(r => r.channel === 'email')
  const sampleSms = smsRows[0] ?? null
  const base = req.smsText ? smsPages(req.smsText) : null
  const mail = emailRow && req.emailSubject
    ? bulkMessageEmail({ subject: req.emailSubject, body: emailRow.body, firstName: firstWord(emailRow.name), audience: emailRow.kind })
    : null

  return {
    recipients,
    estimate: est,
    pricePerPage: settings.smsPricePerPage,
    skipped,
    sample: {
      name: (sampleSms ?? emailRow)?.name ?? null,
      sms: sampleSms?.body ?? null,
      emailSubject: mail?.subject ?? null,
      emailHtml: mail?.html ?? null,
    },
    sms: base && req.smsText
      ? { ...base, culprits: unicodeCulprits(req.smsText), morePagesFor: smsRows.filter(r => r.pages > base.pages).length }
      : null,
    balance,
    balanceShort: balance !== null && est.cost > balance,
    emailOverLimit: est.email > settings.emailDailyLimit,
    emailDailyLimit: settings.emailDailyLimit,
    nightWarning: isNight(req.scheduledAt ?? now),
  }
}

/** The preview as sent to the browser: everything but the full recipient list. */
export function publicPreview(p: BulkPreview & { recipients: Draft[] }): BulkPreview {
  const { recipients: _omit, ...rest } = p
  void _omit
  return { ...rest, skipped: rest.skipped.slice(0, 200) }
}

/** Why a send can't be stored as it stands, or null. Same checks as the sender makes when it starts. */
export function refuseReason(p: Pick<BulkPreview, 'estimate' | 'pricePerPage' | 'balanceShort'>): string | null {
  if (p.estimate.people === 0) return 'Nobody in this group can be reached. Change who it goes to or how it is sent.'
  if (p.estimate.sms > 0 && p.pricePerPage <= 0) return 'Set the SMS price per page first, so the cost can be shown.'
  if (p.balanceShort) return 'Your KudiSMS balance can’t cover this send. Top up, then try again.'
  return null
}
