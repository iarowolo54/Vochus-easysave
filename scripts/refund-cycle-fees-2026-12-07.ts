/**
 * One-off refund (2026-12-07). The offline daily fee is one day's saving per 31-day cycle from the term start (owner's
 * rule), but until 441c022 it was charged once per calendar month, so these 7 open plans paid a second fee on their first
 * December saving while still inside their first or second 31 days. Each fee is refunded in full through refundCashFee
 * (fee-refund.ts): the plan is credited, the agent's and platform's shares come back, a `fee_refund` record, notices and an
 * audit entry are written. Approved by the owner on 2026-12-07. Refuses a deposit already refunded or whose fee differs.
 *
 *   Dry run (rolls back):  npx tsx scripts/refund-cycle-fees-2026-12-07.ts --db /path/to/copy.db
 *   Apply:                 npx tsx scripts/refund-cycle-fees-2026-12-07.ts --db /path/to/dev.db --apply
 */
import { PrismaClient } from '@prisma/client'
import { money } from '../src/lib/money'
import { refundCashFee } from '../src/lib/fee-refund'

// Deposit ref → the extra fee it took, read from production on 2026-12-07. Two more (CST-32290 TXN-99A225A3D4E3 ₦200 and
// CST-93872 TXN-2117A66F0266 ₦200, agent AGT-00009) are held: that agent's commission (₦133.32) can't cover both shares.
const REFUNDS: { who: string; ref: string; fee: number }[] = [
  { who: 'CST-88791 Samuel Adedoyin', ref: 'TXN-3E79963A5E9B', fee: 300 },
  { who: 'CST-93879 Maureen Isimoya', ref: 'TXN-CC6882672D8C', fee: 100 },
  { who: 'CST-93882 Abimbola Olaniyi', ref: 'TXN-F06157AB8709', fee: 200 },
  { who: 'CST-93883 Amos Olatunde', ref: 'TXN-FC0DE26C0570', fee: 1000 },
  { who: 'CST-93884 Modupe Awoyemi', ref: 'TXN-8928144EFB1A', fee: 500 },
]
const REASON = 'The fee is one day’s saving in every 31 days of the plan; this saving fell in the same 31 days as an earlier fee. Refunded on 7 Dec 2026, approved by the owner.'

class DryRun extends Error {}

async function main() {
  const i = process.argv.indexOf('--db')
  const db = i >= 0 ? process.argv[i + 1] : undefined
  if (!db) throw new Error('--db <path> is required')
  const apply = process.argv.includes('--apply')
  const prisma = new PrismaClient({ datasources: { db: { url: `file:${db}` } } })
  try {
    await prisma.$transaction(async tx => {
      for (const r of REFUNDS) {
        const dep = await tx.transaction.findUnique({ where: { ref: r.ref }, select: { id: true, feeTaken: true } })
        if (!dep) throw new Error(`${r.who}: deposit ${r.ref} not found`)
        if (money(dep.feeTaken) !== r.fee) throw new Error(`${r.who}: ${r.ref} took ${dep.feeTaken}, expected ${r.fee}`)
        const out = await refundCashFee(tx, { depositTxnId: dep.id, reason: REASON, actorName: 'Developer' })
        console.log(`${r.who}: ${r.ref} fee ${out.fee} refunded as ${out.ref} (agent ${out.agentShare}, platform ${out.platformShare})`)
      }
      console.log(`Total ${money(REFUNDS.reduce((t, r) => t + r.fee, 0))}`)
      if (!apply) throw new DryRun()
    }, { timeout: 30_000 })
    console.log('Applied.')
  } catch (e) {
    if (!(e instanceof DryRun)) throw e
    console.log('Dry run: everything checked out and was rolled back. Re-run with --apply to write it.')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
