// Placeholders in bulk messages, kept free of server imports so the page can use them for its live counter.
import { smsPages } from '@/lib/sms-pages'

const FIRST_NAME = /\{\s*first\s+name\s*\}/gi
const REFERRAL_CODE = /\{\s*referral\s+code\s*\}/gi
export const usesReferralCode = (t: string | null): boolean => !!t && new RegExp(REFERRAL_CODE.source, 'i').test(t)

export function fillPlaceholders(t: string, v: { firstName: string; referralCode: string | null }): string {
  let out = t.replace(FIRST_NAME, v.firstName)
  if (v.referralCode) return out.replace(REFERRAL_CODE, v.referralCode)
  out = out.replace(REFERRAL_CODE, '')
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ ([.,!?;:])/g, '$1')
}

/** A typical first name's length (Nigerian first names are mostly 4–7 letters) and a real code's length (always 6). */
export const SAMPLE_FIRST_NAME = 'Aminat'
const SAMPLE_CODE = 'K7MP3Q'

/**
 * The live counter under the message box: the text as a typical person gets it, with a name and code filled in.
 * Counting "{First Name}" itself overstates it (12 characters, and SMS counts each brace twice). The confirm step
 * still counts every person exactly.
 */
export function typicalSms(t: string) {
  return smsPages(fillPlaceholders(t, { firstName: SAMPLE_FIRST_NAME, referralCode: SAMPLE_CODE }))
}
