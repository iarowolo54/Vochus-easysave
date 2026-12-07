// One-off promo: text every active cash (offline) customer their own referral code.
//
//   npx tsx scripts/send-referral-promo.ts                         dry run: counts, a sample message, no writes, no SMS
//   NODE_ENV=production npx tsx scripts/send-referral-promo.ts --send --only CST-00001,CST-00002   test on a few customers
//   NODE_ENV=production npx tsx scripts/send-referral-promo.ts --send                              everyone
//   add --limit 50 to send in batches
//
// Safe to run again: each customer sent to is written to the audit log (referral_promo_sms) and skipped next time.
// One SMS per phone number. A customer with no referral code gets one just before their text is sent.
// The message is plain ASCII and at most 160 characters, so it is billed as one SMS page.
import { PrismaClient } from '@prisma/client'
import { sendSMS } from '../src/lib/kudisms'
import { ensureReferralCode } from '../src/lib/referral-code'
import { getReferralSettings } from '../src/lib/referral-settings'

const prisma = new PrismaClient()
const ACTION = 'referral_promo_sms'
const STOP_AFTER_FAILURES = 5 // in a row: the gateway is down or out of credit

export function promoMessage(code: string, amount: number): string {
  return `Vochus Easy Save: Your referral code is ${code}. Refer a friend, earn N${amount.toLocaleString('en-US')} when they register with your agent and make their first savings. Share it today!`
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const send = process.argv.includes('--send')
  const limit = arg('--limit') ? Number(arg('--limit')) : Infinity
  const only = arg('--only')?.split(',').map(s => s.trim()).filter(Boolean)

  const settings = await getReferralSettings(prisma)
  const amount = settings.cashAmount
  if (!settings.on || amount <= 0) {
    console.log(`Referral bonus is ${settings.on ? 'on' : 'OFF'}, cash amount N${amount}. Turn it on and set the cash amount first.`)
    if (send) process.exit(1)
  }

  const sample = promoMessage('K7MP3Q', amount)
  if (sample.length > 160 || /[^\x20-\x7E]/.test(sample)) throw new Error(`Message would cost more than one page (${sample.length} chars): ${sample}`)

  const customers = await prisma.customer.findMany({
    where: { type: 'offline', status: 'Active', ...(only ? { customerId: { in: only } } : {}) },
    select: { id: true, customerId: true, phone: true, referralCode: true },
    orderBy: { createdAt: 'asc' },
  })
  const done = new Set(
    (await prisma.auditLog.findMany({ where: { action: ACTION }, select: { entityId: true } })).map(r => r.entityId),
  )

  const seenPhones = new Set<string>()
  const sharedPhone: string[] = []
  const todo = customers.filter(c => {
    const phone = c.phone.replace(/\s/g, '')
    if (!phone) return false
    if (seenPhones.has(phone)) { sharedPhone.push(c.customerId); return false }
    seenPhones.add(phone)
    return !done.has(c.id)
  })
  if (only) {
    const found = new Set(customers.map(c => c.customerId))
    const missing = only.filter(id => !found.has(id))
    if (missing.length) console.log(`Not active cash customers, skipped: ${missing.join(', ')}`)
  }

  console.log(`Active cash customers: ${customers.length}`)
  console.log(`Already sent: ${customers.filter(c => done.has(c.id)).length}`)
  console.log(`Share a phone with an earlier customer (no second SMS): ${sharedPhone.length}${sharedPhone.length ? ` (${sharedPhone.join(', ')})` : ''}`)
  console.log(`To send now: ${Math.min(todo.length, limit)}, of whom ${todo.slice(0, limit).filter(c => !c.referralCode).length} need a code first`)
  console.log(`Sample (${sample.length} chars, 1 page): ${sample}`)

  if (!send) { console.log('\nDry run: nothing written or sent. Add --send to send.'); return }
  if (process.env.NODE_ENV !== 'production') {
    console.log('\nNot sent: run with NODE_ENV=production, otherwise the SMS sender does nothing.')
    process.exit(1)
  }

  let sent = 0, failed = 0, failedInARow = 0
  for (const c of todo.slice(0, limit)) {
    const code = await ensureReferralCode(prisma, c.id)
    // sms: one-off referral promo for cash customers, approved by the owner (Dec 2026); one page, sent once per customer
    const res = await sendSMS(c.phone, promoMessage(code, amount))
    if (res.success) {
      sent++; failedInARow = 0
      await prisma.auditLog.create({
        data: { action: ACTION, entity: 'Customer', entityId: c.id, details: `Referral promo SMS sent to ${c.customerId}`, actorType: 'system', actorName: 'Developer' },
      })
    } else {
      failed++; failedInARow++
      console.log(`Failed ${c.customerId}: ${res.error}`)
      if (failedInARow >= STOP_AFTER_FAILURES) { console.log(`Stopped after ${STOP_AFTER_FAILURES} failures in a row. Check KudiSMS credit, then run again.`); break }
    }
    await new Promise(r => setTimeout(r, 300))
  }
  console.log(`\nSent ${sent}, failed ${failed}. Run again to retry failures; sent customers are skipped.`)
}

main().finally(() => prisma.$disconnect())
