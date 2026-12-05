// A customer's referral code: 6 characters with no look-alikes (no 0/O, 1/I), random from node:crypto.
// It is NOT the customer ID (CST-…), which is sequential and so guessable. Given the first time it's shown.
import { randomInt } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'

export const REFERRAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const LENGTH = 6
const VALID = new RegExp(`^[${REFERRAL_ALPHABET}]{${LENGTH}}$`)

export function newReferralCode(): string {
  let code = ''
  for (let i = 0; i < LENGTH; i++) code += REFERRAL_ALPHABET[randomInt(REFERRAL_ALPHABET.length)]
  return code
}

/** What the agent typed, tidied (case, spaces, dashes); null when it can't be a code. */
export function normalizeReferralCode(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const code = input.replace(/[\s-]/g, '').toUpperCase()
  return VALID.test(code) ? code : null
}

/** The customer's code, giving them one the first time. */
export async function ensureReferralCode(client: PrismaClient, customerId: string): Promise<string> {
  const row = await client.customer.findUnique({ where: { id: customerId }, select: { referralCode: true } })
  if (!row) throw new Error('Customer not found')
  if (row.referralCode) return row.referralCode
  for (let i = 0; i < 5; i++) {
    const code = newReferralCode()
    try {
      const set = await client.customer.updateMany({ where: { id: customerId, referralCode: null }, data: { referralCode: code } })
      if (set.count === 1) return code
      // Someone gave them one at the same moment: use that.
      const again = await client.customer.findUnique({ where: { id: customerId }, select: { referralCode: true } })
      if (again?.referralCode) return again.referralCode
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e
    }
  }
  throw new Error('Could not give the customer a referral code')
}
