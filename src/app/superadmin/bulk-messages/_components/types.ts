import type { BulkFilters, ChannelMode, Group, Skipped } from '@/lib/bulk-audience'

export type { BulkFilters, ChannelMode, Group }

export type Picked = { kind: 'customer' | 'agent'; id: string; displayId: string; name: string; note: string }

/** What the composer holds; sent as the request body (with idemKey and scheduledAt added on confirm). */
export type Draft = {
  groups: Group[]
  agentIds: string[]
  states: string[]
  lgas: string[]
  status: BulkFilters['status']
  where: NonNullable<BulkFilters['where']>
  noSavingDays: string
  picked: Picked[]
  channelMode: ChannelMode
  smsText: string
  emailSubject: string
  emailBody: string
}

export const EMPTY_DRAFT: Draft = {
  groups: [], agentIds: [], states: [], lgas: [], status: 'active', where: 'all', noSavingDays: '', picked: [],
  channelMode: 'usual', smsText: '', emailSubject: '', emailBody: '',
}

export function requestBody(d: Draft, extra: { idemKey: string; scheduledAt: string | null }) {
  return {
    groups: d.groups, agentIds: d.agentIds, states: d.states, lgas: d.lgas, status: d.status, where: d.where,
    noSavingDays: d.noSavingDays.trim() === '' ? null : Number(d.noSavingDays),
    pickedCustomerIds: d.picked.filter(p => p.kind === 'customer').map(p => p.id),
    pickedAgentIds: d.picked.filter(p => p.kind === 'agent').map(p => p.id),
    channelMode: d.channelMode, smsText: d.smsText, emailSubject: d.emailSubject, emailBody: d.emailBody,
    ...extra,
  }
}

export type Options = { agents: { id: string; agentId: string; name: string; status: string }[]; states: string[]; lgas: { state: string; lga: string }[] }

export type Preview = {
  estimate: { people: number; sms: number; email: number; smsPages: number; cost: number }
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

export type SendStatus = 'Scheduled' | 'Sending' | 'Stopped' | 'Done' | 'NotSent' | 'Cancelled'

export type SendRow = {
  id: string; status: SendStatus; summary: string; channelMode: ChannelMode; smsText: string | null; emailSubject: string | null
  scheduledAt: string; startedAt: string | null; finishedAt: string | null; notSentReason: string | null
  estPeople: number; estSmsPages: number; estCost: number; sentCount: number; failedCount: number; smsPagesSent: number
  waiting: number; createdByName: string; createdAt: string
}

export const STATUS: Record<SendStatus, { label: string; cls: string }> = {
  Scheduled: { label: 'Scheduled', cls: 'bdg-b' },
  Sending: { label: 'Sending', cls: 'bdg-a' },
  Stopped: { label: 'Stopped', cls: 'bdg-r' },
  Done: { label: 'Sent', cls: 'bdg-g' },
  NotSent: { label: 'Not sent', cls: 'bdg-r' },
  Cancelled: { label: 'Cancelled', cls: 'bdg-grey' },
}

export const MODE_LABEL: Record<ChannelMode, string> = {
  usual: 'Usual way',
  sms: 'Text to everyone',
  email: 'Email to everyone with one',
  both: 'Text and email',
}

export async function errorOf(res: Response, fallback: string): Promise<{ message: string; errors?: Record<string, string> }> {
  const d = await res.json().catch(() => ({})) as { error?: string; errors?: Record<string, string> }
  return { message: d.error ?? fallback, errors: d.errors }
}

export const NO_CONNECTION = 'No connection. Check your internet and try again.'
