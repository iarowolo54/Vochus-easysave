// Spin & Win: the database steps. Rules without a database live in src/lib/spin.ts.
// The pool is PlatformWallet 'spin_pool' and holds only the FREE money: a prize is taken out when it is held (the winner
// gave their email) and goes back if it isn't claimed in time. Every pool movement is in the audit log.
import { randomBytes } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { genTxnRef } from '@/lib/ref'
import { money } from '@/lib/money'
import { formatNaira } from '@/lib/format'
import { normalizeEmail } from '@/lib/email'
import { findIdentityConflict } from '@/lib/identity'
import { notifications, notify } from '@/lib/notifications'
import {
  SPIN_DEFAULTS, SPIN_POOL, SPIN_SETTINGS_KEY, holdDecision, isOpen, pickSlice,
  type Slice, type SliceInput, type SpinKind, type SpinSettings,
} from '@/lib/spin'
import { activeBlock, blockDevice, findRepeatPlay, recordClaimRefusal, type DeviceKeys } from '@/lib/spin-device'

type Actor = { id?: string; name: string; type?: string }
const by = (a: Actor) => ({ actorType: a.type ?? 'admin', actorId: a.id, actorName: a.name })
const naira = (n: number) => formatNaira(n, { minor: !Number.isInteger(n) })

export async function getSpinSettings(client: Pick<PrismaClient, 'platformSetting'>): Promise<SpinSettings> {
  const row = await client.platformSetting.findUnique({ where: { key: SPIN_SETTINGS_KEY } })
  if (!row) return { ...SPIN_DEFAULTS }
  try {
    const v = JSON.parse(row.value) as Partial<SpinSettings>
    return {
      enabled: v.enabled === true,
      houseAgentCode: typeof v.houseAgentCode === 'string' && v.houseAgentCode ? v.houseAgentCode : SPIN_DEFAULTS.houseAgentCode,
      holdHours: typeof v.holdHours === 'number' && v.holdHours > 0 ? v.holdHours : SPIN_DEFAULTS.holdHours,
    }
  } catch {
    return { ...SPIN_DEFAULTS }
  }
}

export async function saveSpinSettings(client: PrismaClient, next: SpinSettings, actor: Actor): Promise<void> {
  const before = await getSpinSettings(client)
  const value = JSON.stringify(next)
  await client.$transaction([
    client.platformSetting.upsert({ where: { key: SPIN_SETTINGS_KEY }, create: { key: SPIN_SETTINGS_KEY, value }, update: { value } }),
    client.auditLog.create({
      data: {
        action: 'spin_settings_changed', entity: 'PlatformSetting', entityId: SPIN_SETTINGS_KEY, ...by(actor),
        details: `Spin & Win ${next.enabled ? 'on' : 'off'} (was ${before.enabled ? 'on' : 'off'}); house agent ${next.houseAgentCode}; ${next.holdHours} h to claim`,
      },
    }),
  ])
}

export async function getWheel(client: Pick<PrismaClient, 'spinSlice'>): Promise<Slice[]> {
  const rows = await client.spinSlice.findMany({ orderBy: { position: 'asc' } })
  return rows.map(r => ({ id: r.id, label: r.label, kind: r.kind as SpinKind, amount: r.amount, chance: r.chance, color: r.color }))
}

/** Replaces the whole wheel. Prizes already won keep their own copied label and amount. */
export async function saveWheel(client: PrismaClient, slices: SliceInput[], actor: Actor): Promise<void> {
  await client.$transaction([
    client.spinSlice.deleteMany({}),
    client.spinSlice.createMany({ data: slices.map((s, i) => ({ ...s, position: i })) }),
    client.auditLog.create({
      data: {
        action: 'spin_wheel_changed', entity: 'SpinSlice', ...by(actor),
        details: `Wheel: ${slices.map(s => `${s.label} (${s.kind === 'prize' ? naira(s.amount) : s.kind}, chance ${s.chance})`).join('; ')}`,
      },
    }),
  ])
}

async function poolRow(client: Pick<PrismaClient, 'platformWallet'>) {
  return client.platformWallet.upsert({ where: { type: SPIN_POOL }, create: { type: SPIN_POOL, balance: 0 }, update: {} })
}

export async function poolState(client: PrismaClient): Promise<{ free: number; held: number; paidOut: number }> {
  const [row, held, paid] = await Promise.all([
    poolRow(client),
    client.spinPlay.aggregate({ where: { status: 'Held' }, _sum: { amount: true } }),
    client.spinPlay.aggregate({ where: { status: 'Claimed' }, _sum: { amount: true } }),
  ])
  return { free: money(row.balance), held: money(held._sum.amount ?? 0), paidOut: money(paid._sum.amount ?? 0) }
}

/** Winners sign up under the house agent, so the wheel closes while that agent isn't active (sign-up would refuse them). */
async function houseAgentActive(client: PrismaClient, code: string): Promise<boolean> {
  const a = await client.agent.findFirst({ where: { agentId: code }, select: { status: true } })
  return a?.status === 'Active'
}

export async function spinOpen(client: PrismaClient): Promise<boolean> {
  const [settings, wheel, pool] = await Promise.all([getSpinSettings(client), getWheel(client), poolState(client)])
  return isOpen(settings, wheel, pool.free) && houseAgentActive(client, settings.houseAgentCode)
}

export type SpinResult =
  | { ok: true; token: string; sliceId: string; label: string; kind: SpinKind; amount: number; status: 'Lost' | 'Again' | 'Won'; spinsUsed: number }
  | { ok: false; reason: 'closed' | 'used' | 'blocked' }

/** One spin. A token whose last result was "try again" spins again on the same play; any other token has used its spin. */
export async function spin(client: PrismaClient, token: string | null, rand: number, keys: DeviceKeys, now = new Date()): Promise<SpinResult> {
  const play = token ? await client.spinPlay.findUnique({ where: { token } }) : null
  if (play && play.status !== 'Again') return { ok: false, reason: 'used' }
  if (await activeBlock(client, keys, now)) return { ok: false, reason: 'blocked' }
  const [settings, wheel, pool] = await Promise.all([getSpinSettings(client), getWheel(client), poolState(client)])
  if (!settings.enabled || !(await houseAgentActive(client, settings.houseAgentCode))) return { ok: false, reason: 'closed' }
  // No cookie (or a different one) but this device has spun before: the browser was cleared or a private window opened.
  const repeat = await findRepeatPlay(client, keys, now, play?.id)
  if (repeat) {
    const first = repeat.createdAt.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' })
    await blockDevice(client, keys, 'repeat_device', `tried a new spin without its spin cookie; it first spun on ${first}`, repeat.id)
    return { ok: false, reason: 'blocked' }
  }
  const before = play?.spinsUsed ?? 0
  const slice = pickSlice(wheel, pool.free, rand, before)
  if (!slice) return { ok: false, reason: 'closed' }
  const status = slice.kind === 'prize' ? 'Won' : slice.kind === 'again' ? 'Again' : 'Lost'
  const data = { sliceId: slice.id, label: slice.label, kind: slice.kind, amount: slice.kind === 'prize' ? slice.amount : 0, status, spinsUsed: before + 1 }
  if (play) {
    // Conditional, so two taps at once can't both re-spin.
    const r = await client.spinPlay.updateMany({ where: { id: play.id, status: 'Again', spinsUsed: before }, data })
    if (r.count !== 1) return { ok: false, reason: 'used' }
    return { ok: true, token: play.token, ...data, kind: slice.kind, status }
  }
  const fresh = randomBytes(24).toString('base64url')
  await client.spinPlay.create({ data: { token: fresh, ...data, localKey: keys.localKey, fpKey: keys.fpKey } })
  return { ok: true, token: fresh, ...data, kind: slice.kind, status }
}

export type HoldResult =
  | { ok: true; heldUntil: Date; amount: number; label: string }
  | { ok: false; reason: 'not_won' | 'already_held' | 'pool_empty' | 'email_taken' | 'email_used' | 'blocked' }

/** The winner gave their email: take the prize out of the pool and keep it for them until heldUntil. */
export async function holdPrize(client: PrismaClient, token: string, rawEmail: string, now: Date): Promise<HoldResult> {
  const email = normalizeEmail(rawEmail)
  const [play, settings, pool] = await Promise.all([
    client.spinPlay.findUnique({ where: { token } }), getSpinSettings(client), poolState(client),
  ])
  const d = holdDecision(play, pool.free)
  if (d !== 'ok' || !play) return { ok: false, reason: d === 'ok' ? 'not_won' : d }
  if (play.localKey && await activeBlock(client, { localKey: play.localKey, fpKey: play.fpKey })) return { ok: false, reason: 'blocked' }
  if (await findIdentityConflict(client, { email })) {
    await recordClaimRefusal(client, play.id, email)
    return { ok: false, reason: 'email_taken' }
  }
  // Only a claimed prize (its email confirmed at sign-up) uses up an email: an unconfirmed hold can't lock someone
  // else's address out. A second hold for the same email just runs out, because only one account can use it.
  const other = await client.spinPlay.findFirst({ where: { email, status: 'Claimed' }, select: { id: true } })
  if (other) {
    await recordClaimRefusal(client, play.id, email)
    return { ok: false, reason: 'email_used' }
  }
  const heldUntil = new Date(now.getTime() + settings.holdHours * 3_600_000)
  try {
    await client.$transaction(async tx => {
      const taken = await tx.platformWallet.updateMany({ where: { type: SPIN_POOL, balance: { gte: play.amount } }, data: { balance: { decrement: play.amount } } })
      if (taken.count !== 1) throw new HoldFailed('pool_empty')
      const held = await tx.spinPlay.updateMany({ where: { id: play.id, status: 'Won' }, data: { status: 'Held', email, heldAt: now, heldUntil } })
      if (held.count !== 1) throw new HoldFailed('already_held')
      const after = await tx.platformWallet.findUniqueOrThrow({ where: { type: SPIN_POOL }, select: { balance: true } })
      await tx.auditLog.create({
        data: {
          action: 'spin_prize_held', entity: 'SpinPlay', entityId: play.id, actorType: 'system', actorName: 'System',
          details: `${naira(play.amount)} Spin & Win prize held for ${email} until ${heldUntil.toISOString()}; pool ${naira(money(after.balance))} free`,
        },
      })
    })
  } catch (e) {
    if (e instanceof HoldFailed) return { ok: false, reason: e.reason }
    throw e
  }
  return { ok: true, heldUntil, amount: play.amount, label: play.label }
}

class HoldFailed extends Error {
  constructor(readonly reason: 'pool_empty' | 'already_held') { super(reason) }
}

export type ClaimResult = { claimed: true; amount: number } | { claimed: false; reason: 'expired' | 'not_held' | 'wrong_email' }

/** Inside the sign-up: pay a held prize into the new customer's bonus balance. Pays once (conditional Held → Claimed). */
export async function claimSpinPrize(
  tx: Prisma.TransactionClient, token: string, customer: { id: string; email: string; firstName: string; lastName: string }, now: Date,
): Promise<ClaimResult> {
  const email = normalizeEmail(customer.email)
  const r = await tx.spinPlay.updateMany({
    where: { token, status: 'Held', email, heldUntil: { gt: now } },
    data: { status: 'Claimed', customerId: customer.id, claimedAt: now },
  })
  if (r.count !== 1) {
    const p = await tx.spinPlay.findUnique({ where: { token }, select: { status: true, email: true } })
    if (!p || (p.status !== 'Held' && p.status !== 'Expired')) return { claimed: false, reason: 'not_held' }
    if (p.email !== email) return { claimed: false, reason: 'wrong_email' }
    return { claimed: false, reason: 'expired' }
  }
  const play = await tx.spinPlay.findUniqueOrThrow({ where: { token }, select: { id: true, amount: true } })
  await payPrize(tx, play, { ...customer, email }, 'at sign-up')
  return { claimed: true, amount: play.amount }
}

// ---- Signed-in online customers -------------------------------------------------------------------------------------
// An online customer already has an account, so there's nothing to hold: a win comes out of the pool and goes into their
// bonus balance at once. One play per account (SpinPlay.customerId is unique) and, as for new users, one per device.
// Cash savers are left out: an agent registered them, and Spin & Win is for people who signed up themselves.

type SpinCustomer = { id: string; email: string | null; firstName: string; lastName: string; type: string; status: string }

export async function findSpinCustomer(client: Pick<PrismaClient, 'customer'>, id: string): Promise<SpinCustomer | null> {
  return client.customer.findUnique({ where: { id }, select: { id: true, email: true, firstName: true, lastName: true, type: true, status: true } })
}

export const canSpinAsCustomer = (c: Pick<SpinCustomer, 'type' | 'status'>) => c.type === 'online' && c.status.toLowerCase() === 'active'

/**
 * A prize this device won before signing in, still unpaid and not tied to an account: the signed-in customer may collect it.
 * A Held prize was promised to one email (and its link, which carries the token, was emailed there), so only the account
 * with that email may collect it, and only before the hold runs out — a forwarded link can't move it to someone else.
 */
export async function collectablePlay(client: Pick<PrismaClient, 'spinPlay'>, token: string | null, customerEmail: string | null, now = new Date()) {
  if (!token) return null
  const p = await client.spinPlay.findUnique({ where: { token }, select: { id: true, status: true, amount: true, customerId: true, email: true, label: true, kind: true, sliceId: true, heldUntil: true, localKey: true, fpKey: true } })
  if (!p || p.customerId) return null
  if (p.status === 'Won') return p
  const email = customerEmail ? normalizeEmail(customerEmail) : null
  return p.status === 'Held' && email && p.email === email && p.heldUntil && p.heldUntil > now ? p : null
}

export type CustomerSpinResult =
  | { ok: true; sliceId: string; label: string; kind: SpinKind; amount: number; status: 'Lost' | 'Again' | 'Claimed' }
  | { ok: false; reason: 'closed' | 'used' | 'blocked' | 'not_online' | 'device_used' | 'collect_first' }

export async function spinAsCustomer(
  client: PrismaClient, customer: SpinCustomer, rand: number, keys: DeviceKeys, guestToken: string | null, now = new Date(),
): Promise<CustomerSpinResult> {
  if (!canSpinAsCustomer(customer)) return { ok: false, reason: 'not_online' }
  const own = await client.spinPlay.findUnique({ where: { customerId: customer.id } })
  if (own && own.status !== 'Again') return { ok: false, reason: 'used' }
  // A prize won on this device before signing in is collected, not added to with another spin.
  if (!own && await collectablePlay(client, guestToken, customer.email, now)) return { ok: false, reason: 'collect_first' }
  if (await activeBlock(client, keys, now)) return { ok: false, reason: 'blocked' }
  const [settings, wheel, pool] = await Promise.all([getSpinSettings(client), getWheel(client), poolState(client)])
  if (!settings.enabled || !(await houseAgentActive(client, settings.houseAgentCode))) return { ok: false, reason: 'closed' }
  // One spin per device, also for signed-in customers (agreed: two people sharing a phone get one spin between them).
  // Refused, not blocked: signing into a second account isn't cheating the way clearing the browser is.
  if (await findRepeatPlay(client, keys, now, own?.id)) return { ok: false, reason: 'device_used' }
  const before = own?.spinsUsed ?? 0
  const slice = pickSlice(wheel, pool.free, rand, before)
  if (!slice) return { ok: false, reason: 'closed' }
  const won = slice.kind === 'prize'
  const status = won ? 'Claimed' : slice.kind === 'again' ? 'Again' : 'Lost'
  const data = {
    sliceId: slice.id, label: slice.label, kind: slice.kind, amount: won ? slice.amount : 0, status, spinsUsed: before + 1,
    ...(won ? { email: customer.email ? normalizeEmail(customer.email) : null, claimedAt: now } : {}),
  }
  try {
    await client.$transaction(async tx => {
      if (won) {
        const taken = await tx.platformWallet.updateMany({ where: { type: SPIN_POOL, balance: { gte: slice.amount } }, data: { balance: { decrement: slice.amount } } })
        if (taken.count !== 1) throw new SpinFailed('closed')
      }
      let playId: string
      if (own) {
        // Conditional, so two taps at once can't both re-spin.
        const r = await tx.spinPlay.updateMany({ where: { id: own.id, status: 'Again', spinsUsed: before }, data })
        if (r.count !== 1) throw new SpinFailed('used')
        playId = own.id
      } else {
        // customerId is unique: a second spin racing this one fails here.
        const p = await tx.spinPlay.create({ data: { token: randomBytes(24).toString('base64url'), ...data, customerId: customer.id, localKey: keys.localKey, fpKey: keys.fpKey } })
        playId = p.id
      }
      if (won) await payPrize(tx, { id: playId, amount: slice.amount }, customer, 'from a spin in their account')
    })
  } catch (e) {
    if (e instanceof SpinFailed) return { ok: false, reason: e.reason === 'used' ? 'used' : 'closed' }
    if (isUniqueViolation(e)) return { ok: false, reason: 'used' }
    throw e
  }
  return { ok: true, sliceId: slice.id, label: slice.label, kind: slice.kind, amount: data.amount, status }
}

export type CollectResult = { ok: true; amount: number } | { ok: false; reason: 'not_online' | 'used' | 'nothing' | 'pool_empty' | 'blocked' }

/** The customer won on this device before signing in: pay that prize into their account. */
export async function collectGuestPrize(client: PrismaClient, customer: SpinCustomer, guestToken: string | null, now = new Date()): Promise<CollectResult> {
  if (!canSpinAsCustomer(customer)) return { ok: false, reason: 'not_online' }
  if (await client.spinPlay.findUnique({ where: { customerId: customer.id }, select: { id: true } })) return { ok: false, reason: 'used' }
  const play = await collectablePlay(client, guestToken, customer.email, now)
  if (!play) return { ok: false, reason: 'nothing' }
  if (play.localKey && await activeBlock(client, { localKey: play.localKey, fpKey: play.fpKey }, now)) return { ok: false, reason: 'blocked' }
  try {
    await client.$transaction(async tx => {
      // A Held prize already came out of the pool when the email was given; a Won one comes out now.
      if (play.status === 'Won') {
        const taken = await tx.platformWallet.updateMany({ where: { type: SPIN_POOL, balance: { gte: play.amount } }, data: { balance: { decrement: play.amount } } })
        if (taken.count !== 1) throw new SpinFailed('pool_empty')
      }
      const r = await tx.spinPlay.updateMany({
        where: { id: play.id, status: play.status, customerId: null, ...(play.status === 'Held' ? { email: play.email, heldUntil: { gt: now } } : {}) },
        data: { status: 'Claimed', customerId: customer.id, email: customer.email ? normalizeEmail(customer.email) : null, claimedAt: now },
      })
      if (r.count !== 1) throw new SpinFailed('nothing')
      await payPrize(tx, play, customer, 'after signing in (won before signing in)')
    })
  } catch (e) {
    if (e instanceof SpinFailed) return { ok: false, reason: e.reason === 'pool_empty' ? 'pool_empty' : 'nothing' }
    if (isUniqueViolation(e)) return { ok: false, reason: 'used' }
    throw e
  }
  return { ok: true, amount: play.amount }
}

class SpinFailed extends Error {
  constructor(readonly reason: 'closed' | 'used' | 'pool_empty' | 'nothing') { super(reason) }
}
const isUniqueViolation = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'P2002'

/** Pays a Claimed play into the customer's bonus balance: balance, wallet entry, audit and notice, inside the caller's transaction. */
async function payPrize(
  tx: Prisma.TransactionClient, play: { id: string; amount: number },
  customer: { id: string; email: string | null; firstName: string; lastName: string }, how: string,
): Promise<void> {
  // One paid prize per email, checked again inside the transaction (emails are unique per account).
  if (customer.email && await tx.spinPlay.count({ where: { email: customer.email, status: 'Claimed' } }) > 1) {
    throw new Error('A Spin & Win prize was already paid to this email')
  }
  const after = await tx.customer.update({ where: { id: customer.id }, data: { walletBalance: { increment: play.amount } }, select: { walletBalance: true } })
  const ref = genTxnRef('SW')
  await tx.customerWalletEntry.create({ data: { customerId: customer.id, type: 'spin_prize', amount: play.amount, balanceAfter: money(after.walletBalance), ref } })
  await tx.auditLog.create({
    data: {
      action: 'spin_prize_claimed', entity: 'SpinPlay', entityId: play.id, actorType: 'customer', actorId: customer.id, actorName: `${customer.firstName} ${customer.lastName}`,
      details: `${naira(play.amount)} Spin & Win prize (${ref}) paid into ${customer.firstName} ${customer.lastName}’s bonus balance ${how}`,
    },
  })
  // notify: spinPrizeWon
  await notify(tx, notifications.spinPrizeWon({ playId: play.id, customerId: customer.id, amount: play.amount }))
}

/** Nightly: prizes not claimed in time go back to the pool. */
export async function releaseExpiredHolds(client: PrismaClient, now: Date): Promise<number> {
  const due = await client.spinPlay.findMany({ where: { status: 'Held', heldUntil: { lte: now } }, select: { id: true, amount: true, email: true }, take: 500 })
  let released = 0
  for (const p of due) {
    await client.$transaction(async tx => {
      const r = await tx.spinPlay.updateMany({ where: { id: p.id, status: 'Held' }, data: { status: 'Expired' } })
      if (r.count !== 1) return
      const after = await tx.platformWallet.update({ where: { type: SPIN_POOL }, data: { balance: { increment: p.amount } }, select: { balance: true } })
      await tx.auditLog.create({
        data: {
          action: 'spin_prize_expired', entity: 'SpinPlay', entityId: p.id, actorType: 'system', actorName: 'System',
          details: `${naira(p.amount)} Spin & Win prize for ${p.email ?? 'unknown'} not claimed in time — back in the pool (${naira(money(after.balance))} free)`,
        },
      })
      released++
    })
  }
  return released
}

/** Super admin adds to (delta > 0) or takes out of (delta < 0) the free pool. Can't take out money held for winners. */
export async function adjustPool(client: PrismaClient, delta: number, note: string, actor: Actor): Promise<{ ok: true; free: number } | { ok: false; error: string }> {
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100_000_000) return { ok: false, error: 'Enter a whole-naira amount.' }
  const why = note.trim().slice(0, 200)
  if (!why) return { ok: false, error: 'Add a short note, like where the money came from.' }
  await poolRow(client)
  try {
    const free = await client.$transaction(async tx => {
      const r = await tx.platformWallet.updateMany({
        where: delta < 0 ? { type: SPIN_POOL, balance: { gte: -delta } } : { type: SPIN_POOL },
        data: { balance: { increment: delta } },
      })
      if (r.count !== 1) throw new HoldFailed('pool_empty')
      const after = await tx.platformWallet.findUniqueOrThrow({ where: { type: SPIN_POOL }, select: { balance: true } })
      await tx.auditLog.create({
        data: {
          action: delta > 0 ? 'spin_pool_topup' : 'spin_pool_takeout', entity: 'PlatformWallet', entityId: SPIN_POOL, ...by(actor),
          details: `${delta > 0 ? 'Added' : 'Took out'} ${naira(Math.abs(delta))} ${delta > 0 ? 'to' : 'from'} the Spin & Win pool — ${why}. Free now ${naira(money(after.balance))}`,
        },
      })
      return money(after.balance)
    })
    return { ok: true, free }
  } catch (e) {
    if (e instanceof HoldFailed) return { ok: false, error: 'That’s more than the pool has free. Money held for winners can’t be taken out.' }
    throw e
  }
}
