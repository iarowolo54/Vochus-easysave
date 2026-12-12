import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { SpinBlockReason } from '@/lib/spin'

/**
 * Spin & Win cheat detection. The page sends one header with a random id it keeps in the browser's storage and a
 * fingerprint of the device (src/components/spin/device.ts). We keep only hashes: the stored id on its own, and the
 * fingerprint joined to the network it came from, so two identical phones in different places don't look like one.
 *
 * None of this can be fully trusted (a script can send anything); it stops the everyday cheat of clearing the
 * browser or opening a private window. The money is protected separately: a new account, one prize per email and
 * one prize per bank account.
 */
export const SPIN_DEVICE_HEADER = 'x-spin-device'
/** How far back a stored browser id counts as the same device (it lasts until the browser's data is cleared). */
export const LOCAL_LOOKBACK_DAYS = 365
/**
 * How long a fingerprint on the same network counts, both to spot a repeat and to keep a block on it. Short on
 * purpose: identical phones on one mobile network can share a fingerprint, so a cheater must never shut out
 * everyone with the same phone for long. It still catches the usual trick: spin, then open a private window.
 * A block on the stored browser id has no time limit.
 */
export const FP_LOOKBACK_DAYS = 1
/** Claims refused for one play (emails that already have an account or a prize) before its device is blocked. */
export const MAX_CLAIM_REFUSALS = 3

export type DeviceKeys = { localKey: string; fpKey: string | null }
type Db = PrismaClient | Prisma.TransactionClient
const DAY = 86_400_000

/** The part of an address shared by one home or one mobile mast: the first 3 parts of IPv4, the first 4 of IPv6. */
export function ipNetwork(ip: string): string {
  const v = ip.trim().toLowerCase().replace(/^::ffff:/, '')
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v.split('.').slice(0, 3).join('.')
  if (v.includes(':')) return v.split(':').slice(0, 4).join(':')
  return v || 'unknown'
}

/** "<stored id>.<fingerprint>" from the page; the fingerprint may be missing on browsers that can't make one. */
export function parseDeviceHeader(raw: string | null): { localId: string; fp: string | null } | null {
  if (!raw) return null
  const [localId, fp] = raw.trim().split('.')
  if (!localId || !/^[A-Za-z0-9_-]{16,64}$/.test(localId)) return null
  return { localId, fp: fp && /^[a-f0-9]{64}$/.test(fp) ? fp : null }
}

const sha = (v: string) => createHash('sha256').update(v).digest('hex')

export function deviceKeys(raw: string | null, ip: string): DeviceKeys | null {
  const d = parseDeviceHeader(raw)
  if (!d) return null
  return { localKey: sha(`local:${d.localId}`), fpKey: d.fp ? sha(`fp:${d.fp}|${ipNetwork(ip)}`) : null }
}

/** Plays count from the later of the look-back window and the last time staff unblocked this device. */
export function lookbackSince(now: Date, days: number, liftedAt: Date | null): Date {
  const window = new Date(now.getTime() - days * DAY)
  return liftedAt && liftedAt > window ? liftedAt : window
}

function keyFilter(keys: DeviceKeys) {
  return [{ localKey: keys.localKey }, ...(keys.fpKey ? [{ fpKey: keys.fpKey }] : [])]
}

export async function activeBlock(client: Db, keys: DeviceKeys, now = new Date()) {
  const fpSince = new Date(now.getTime() - FP_LOOKBACK_DAYS * DAY)
  return client.spinBlock.findFirst({
    where: {
      liftedAt: null,
      OR: [{ localKey: keys.localKey }, ...(keys.fpKey ? [{ fpKey: keys.fpKey, createdAt: { gte: fpSince } }] : [])],
    },
    select: { id: true, reason: true },
  })
}

/**
 * A device with no spin cookie that has spun before: it cleared the browser or opened a private window.
 * `exceptPlayId` is the cookie's own play (a "Try again" spin), which never counts against itself.
 */
export async function findRepeatPlay(client: Db, keys: DeviceKeys, now: Date, exceptPlayId?: string) {
  const lift = await client.spinBlock.findFirst({
    where: { liftedAt: { not: null }, OR: keyFilter(keys) }, orderBy: { liftedAt: 'desc' }, select: { liftedAt: true },
  })
  const liftedAt = lift?.liftedAt ?? null
  return client.spinPlay.findFirst({
    where: {
      ...(exceptPlayId ? { id: { not: exceptPlayId } } : {}),
      OR: [
        { localKey: keys.localKey, createdAt: { gte: lookbackSince(now, LOCAL_LOOKBACK_DAYS, liftedAt) } },
        ...(keys.fpKey ? [{ fpKey: keys.fpKey, createdAt: { gte: lookbackSince(now, FP_LOOKBACK_DAYS, liftedAt) } }] : []),
      ],
    },
    select: { id: true, createdAt: true },
  })
}

/** Block the device (both of its keys) and write it to the audit log. Does nothing if it's already blocked. */
export async function blockDevice(
  client: Db, keys: { localKey: string | null; fpKey: string | null }, reason: SpinBlockReason, details: string, playId?: string | null,
): Promise<boolean> {
  if (!keys.localKey && !keys.fpKey) return false
  // Already blocked by a block that still applies (a fingerprint block only lasts FP_LOOKBACK_DAYS).
  const fpSince = new Date(Date.now() - FP_LOOKBACK_DAYS * DAY)
  const or = [...(keys.localKey ? [{ localKey: keys.localKey }] : []), ...(keys.fpKey ? [{ fpKey: keys.fpKey, createdAt: { gte: fpSince } }] : [])]
  if (await client.spinBlock.findFirst({ where: { liftedAt: null, OR: or }, select: { id: true } })) return false
  const b = await client.spinBlock.create({ data: { localKey: keys.localKey, fpKey: keys.fpKey, reason, details, playId: playId ?? null } })
  await client.auditLog.create({
    data: { action: 'spin_device_blocked', entity: 'SpinBlock', entityId: b.id, actorType: 'system', actorName: 'System', details: `Spin & Win device blocked: ${details}` },
  })
  return true
}

/** A claim for this play was refused (email already has an account or a prize). Enough of them blocks its device. */
export async function recordClaimRefusal(client: Db, playId: string, email: string): Promise<boolean> {
  const p = await client.spinPlay.update({ where: { id: playId }, data: { refusals: { increment: 1 } }, select: { refusals: true, localKey: true, fpKey: true } })
  if (p.refusals < MAX_CLAIM_REFUSALS) return false
  return blockDevice(client, p, 'email_tries', `${p.refusals} claims refused, the last with ${email}`, playId)
}

export async function liftBlock(client: PrismaClient, id: string, actor: { id?: string; name: string; type: string }) {
  const b = await client.spinBlock.findUnique({ where: { id }, select: { id: true, liftedAt: true, details: true } })
  if (!b) return { ok: false as const, status: 404, error: 'Block not found.' }
  if (b.liftedAt) return { ok: false as const, status: 409, error: 'This device is already unblocked.' }
  return client.$transaction(async tx => {
    const r = await tx.spinBlock.updateMany({ where: { id, liftedAt: null }, data: { liftedAt: new Date(), liftedBy: actor.name } })
    if (r.count !== 1) return { ok: false as const, status: 409, error: 'This device is already unblocked.' }
    await tx.auditLog.create({
      data: { action: 'spin_device_unblocked', entity: 'SpinBlock', entityId: id, actorType: actor.type, actorId: actor.id, actorName: actor.name, details: `Spin & Win device unblocked (was: ${b.details})` },
    })
    return { ok: true as const }
  })
}

/**
 * One Spin & Win prize per bank account. If this customer won a prize, has another prize winner already sent bonus
 * money to this bank account? `statuses` is which of their withdrawals count: Pending and Paid when asking,
 * Paid when staff mark one paid. Returns the other winner's customer id, or null.
 */
export async function bankUsedByOtherWinner(
  client: Db, customerId: string, bankCode: string, accountNumber: string, statuses: string[],
): Promise<string | null> {
  const won = await client.spinPlay.findFirst({ where: { customerId, status: 'Claimed' }, select: { id: true } })
  if (!won) return null
  const others = await client.bonusWithdrawal.findMany({
    where: { bankCode, accountNumber, status: { in: statuses }, customerId: { not: customerId } },
    select: { customerId: true }, distinct: ['customerId'],
  })
  if (!others.length) return null
  const winner = await client.spinPlay.findFirst({
    where: { status: 'Claimed', customerId: { in: others.map(o => o.customerId) } }, select: { customerId: true },
  })
  return winner?.customerId ?? null
}

/** Block the device a customer won their prize on (used when they break the one-prize-per-bank-account rule). */
export async function blockWinnerDevice(client: Db, customerId: string, details: string): Promise<boolean> {
  const play = await client.spinPlay.findFirst({ where: { customerId, status: 'Claimed' }, select: { id: true, localKey: true, fpKey: true } })
  if (!play) return false
  return blockDevice(client, play, 'bank_shared', details, play.id)
}
