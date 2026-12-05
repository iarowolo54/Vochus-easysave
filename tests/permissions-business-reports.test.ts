//   NEXTAUTH_SECRET=test npx tsx --test tests/permissions-business-reports.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SCREENS, parsePermissions } from '../src/lib/permissions'

test('business-reports is a view-only money screen, separate from Problems reported', () => {
  const s = SCREENS.filter((x) => x.key === 'business-reports')
  assert.equal(s.length, 1)
  assert.equal(s[0].label, 'Business reports')
  assert.equal(s[0].group, 'Money')
  assert.deepEqual([...s[0].actions], ['view'])
})

test('business-reports:view is a valid permission and :manage is not', () => {
  assert.deepEqual(parsePermissions(JSON.stringify(['business-reports:view', 'business-reports:manage'])), ['business-reports:view'])
})
