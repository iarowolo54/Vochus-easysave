import { test } from 'node:test'
import assert from 'node:assert/strict'
import { referralInviteEmail } from '../src/lib/referral-invite-email'
import { REFERRAL_INVITE_HOURS } from '../src/lib/referral-invite'

const base = { firstName: 'ada', agentName: 'chika obi', referrerFirstName: 'tunde', link: 'https://example.com/join?token=a&b=1' }

test('subject names the agent and Vochus Easy Save', () => {
  const { subject } = referralInviteEmail(base)
  assert.match(subject, /Chika Obi/)
  assert.match(subject, /Vochus Easy Save/)
})

test('html has the escaped link and the referrer', () => {
  const { html } = referralInviteEmail(base)
  assert.ok(html.includes('https://example.com/join?token=a&#38;b=1'))
  assert.ok(html.includes('Tunde'))
})

test('names with HTML characters are escaped', () => {
  const { html } = referralInviteEmail({ ...base, firstName: '<b>x</b>', agentName: '<i>y</i>', referrerFirstName: '<u>z</u>' })
  assert.ok(!html.includes('<b>x</b>'))
  assert.ok(!html.includes('<i>y</i>'))
  assert.ok(!html.includes('<u>z</u>'))
  assert.ok(html.includes('&#60;u&#62;z&#60;/u&#62;'))
})

test('note says how long the link works, that it is single use, and how to get a new one', () => {
  const { html } = referralInviteEmail(base)
  assert.ok(html.includes(`The link works for ${REFERRAL_INVITE_HOURS} hours and can be used once.`))
  assert.ok(html.includes('ask your agent for a new one'))
  assert.ok(html.includes('you can ignore this email'))
  assert.ok(!html.includes('works until you use it'))
})
