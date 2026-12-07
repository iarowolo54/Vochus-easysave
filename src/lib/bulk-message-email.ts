// The office's free-text announcement email (super-admin "Send SMS or email"). The admin types a subject and a plain
// body; placeholders are filled in before this is called. Everything typed is escaped by renderEmail.
import { emailMessage } from '@/lib/email-template'

/** Blank line = new paragraph; a single newline stays inside the paragraph as a line break. */
function paragraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
}

export function bulkMessageEmail(input: {
  subject: string
  body: string
  firstName: string
  audience: 'customer' | 'agent'
}): { subject: string; html: string } {
  const subject = input.subject.trim()
  const paras = paragraphs(input.body)
  const name = input.firstName.trim()
  // The preheader adds to the subject: it opens with the message itself, flattened to one short line.
  const flat = paras.join(' ').replace(/\s+/g, ' ')
  const preheader = flat.length > 110 ? `${flat.slice(0, 107).trimEnd()}...` : flat || 'A message from Vochus Easy Save.'
  return emailMessage({
    subject,
    preheader,
    tone: 'success',
    audience: input.audience,
    statusLabel: '',
    heading: subject,
    intro: name ? `Hi ${name},` : 'Hello,',
    paragraphs: paras,
    rows: [],
    // An announcement, not a security email: the footer just offers help.
    routine: true,
  })
}
