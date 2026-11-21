// Saved progress of an invited agent's sign-up: what is kept, what is refused, and where it reopens.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeDraft, parseDraft, resumeStep, findConfirmedEmail, EMAIL_CONFIRM_WINDOW_MS } from '../src/lib/agent-onboard-draft'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

test('keeps the form fields, drops the NIN, password and unknown keys', () => {
  const r = sanitizeDraft({
    step: 3, photo: PNG,
    form: { firstName: 'Ada', phone: '08091234567', nin: '12345678901', password: 'secret', role: 'superadmin' },
    password: 'secret',
  })
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.draft.step, 3)
  assert.equal(r.draft.photo, PNG)
  assert.equal(r.draft.form.firstName, 'Ada')
  assert.equal(r.draft.form.phone, '08091234567')
  const stored = JSON.stringify(r.draft)
  assert.ok(!stored.includes('12345678901'), 'no NIN')
  assert.ok(!stored.includes('secret'), 'no password')
  assert.ok(!stored.includes('superadmin'), 'no unknown keys')
})

test('narrows bad values instead of storing them', () => {
  const r = sanitizeDraft({ step: 9, form: { firstName: 42, lastName: 'x'.repeat(500) } })
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.draft.step, 1)
  assert.equal(r.draft.form.firstName, '')
  assert.equal(r.draft.form.lastName.length, 200)
  assert.equal(r.draft.photo, null)
  assert.ok(sanitizeDraft(null).ok)
})

test('refuses something that is not a photo', () => {
  assert.equal(sanitizeDraft({ step: 2, photo: 'data:text/html;base64,PHNjcmlwdD4=' }).ok, false)
})

test('reads back what was saved; unreadable drafts are no draft', () => {
  const r = sanitizeDraft({ step: 2, form: { firstName: 'Ada' }, photo: PNG })
  assert.ok(r.ok)
  if (!r.ok) return
  assert.deepEqual(parseDraft(JSON.stringify(r.draft)), r.draft)
  assert.equal(parseDraft(null), null)
  assert.equal(parseDraft('not json'), null)
  assert.equal(parseDraft('"text"'), null)
})

test('never reopens past Verify Email while the email is not confirmed', () => {
  const draft = parseDraft(JSON.stringify({ step: 4, form: {} }))
  assert.ok(draft)
  if (!draft) return
  assert.equal(resumeStep(draft, false), 3)
  assert.equal(resumeStep(draft, true), 4)
  assert.equal(resumeStep({ ...draft, step: 2 }, false), 2)
})

test('a confirmed email counts for the window the final submit uses', async () => {
  let seen: { where: { createdAt: { gte: Date } } } | undefined
  const db = { emailOTP: { findFirst: async (args: { where: { email: string; verified: true; createdAt: { gte: Date } } }) => { seen = args; return { id: 'x' } } } }
  const now = Date.UTC(2026, 10, 21, 12)
  assert.deepEqual(await findConfirmedEmail(db as never, 'a@b.c', now), { id: 'x' })
  assert.equal(seen?.where.createdAt.gte.getTime(), now - EMAIL_CONFIRM_WINDOW_MS)
})
