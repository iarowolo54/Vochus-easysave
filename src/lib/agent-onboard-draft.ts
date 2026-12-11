// Saved progress of an invited agent's registration form (AgentInvite.draft).
//
// The invite email's "Complete registration" button often opens in Gmail's in-app browser, which closes when the agent
// goes back to the inbox for the confirm-email code. Keeping the draft against the invite (not in the browser) means
// tapping the button again, in any browser, carries on where they left off. The invite link is the only key, so the
// draft keeps the least it can: never the password, and not the NIN.
import { validatePhoto } from '@/lib/photo'

export const DRAFT_FIELDS = [
  'firstName', 'lastName', 'phone', 'dob', 'gender', 'state', 'lga', 'address', 'nokName', 'nokPhone', 'country', 'city',
] as const

export type DraftField = typeof DRAFT_FIELDS[number]
export type OnboardDraft = { step: number; form: Record<DraftField, string>; photo: string | null }

const MAX_TEXT = 200
const STEP_COUNT = 4
/** How long a confirmed email counts before registration must confirm it again (matches the final submit check). */
export const EMAIL_CONFIRM_WINDOW_MS = 60 * 60_000

function emptyForm(): Record<DraftField, string> {
  return Object.fromEntries(DRAFT_FIELDS.map(k => [k, ''])) as Record<DraftField, string>
}

function narrowStep(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= STEP_COUNT ? value : 1
}

function narrowForm(value: unknown): Record<DraftField, string> {
  const form = emptyForm()
  if (!value || typeof value !== 'object') return form
  const src = value as Record<string, unknown>
  for (const k of DRAFT_FIELDS) {
    const v = src[k]
    if (typeof v === 'string') form[k] = v.slice(0, MAX_TEXT)
  }
  return form
}

/** Narrows an untrusted request body to a draft; only a bad photo is refused, everything else is trimmed or dropped. */
export function sanitizeDraft(body: unknown): { ok: true; draft: OnboardDraft } | { ok: false; error: string } {
  const src = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const photo = typeof src.photo === 'string' && src.photo !== '' ? src.photo : null
  const check = validatePhoto(photo)
  if (!check.ok) return { ok: false, error: check.error }
  return { ok: true, draft: { step: narrowStep(src.step), form: narrowForm(src.form), photo } }
}

/** Reads a stored draft; anything unreadable is treated as no draft. */
export function parseDraft(stored: string | null | undefined): OnboardDraft | null {
  if (!stored) return null
  try {
    const raw: unknown = JSON.parse(stored)
    if (!raw || typeof raw !== 'object') return null
    const src = raw as Record<string, unknown>
    const photo = typeof src.photo === 'string' && validatePhoto(src.photo).ok ? src.photo : null
    return { step: narrowStep(src.step), form: narrowForm(src.form), photo }
  } catch {
    return null
  }
}

/** The step to reopen on: never past Verify Email while the email isn't (or is no longer) confirmed. */
export function resumeStep(draft: OnboardDraft, emailVerified: boolean): number {
  return !emailVerified && draft.step > 3 ? 3 : draft.step
}

type OtpReader = {
  emailOTP: {
    findFirst(args: {
      where: { email: string; verified: true; createdAt: { gte: Date } }
      orderBy: { createdAt: 'desc' }
    }): Promise<{ id: string } | null>
  }
}

/** The confirmed code that lets this email finish registering, if there is one still in its window. */
export function findConfirmedEmail(db: OtpReader, email: string, now: number = Date.now()) {
  return db.emailOTP.findFirst({
    where: { email, verified: true, createdAt: { gte: new Date(now - EMAIL_CONFIRM_WINDOW_MS) } },
    orderBy: { createdAt: 'desc' },
  })
}
