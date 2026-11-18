// Fills Customer.firstSavedAt / firstSavedAgentId from saving history (docs/superpowers/specs/2026-11-18-agent-monthly-award-design.md).
// Run once, after the deploy that ships the monthly award:   npx tsx scripts/backfill-first-saved.ts [--dry-run]
// Only the customer's own savings count (agent-paid ones are skipped). Write-once, so running it again changes nothing.
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const dry = process.argv.includes('--dry-run')
  let stamped = 0
  let cursor: string | undefined
  for (;;) {
    const batch = await prisma.customer.findMany({
      // id > cursor, not Prisma's cursor+skip: stamped rows leave the filter, so skip:1 would jump a real row.
      where: { firstSavedAt: null, ...(cursor && { id: { gt: cursor } }) },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 200,
    })
    if (!batch.length) break
    cursor = batch[batch.length - 1].id
    for (const c of batch) {
      const first = await prisma.transaction.findFirst({
        where: { customerId: c.id, type: 'saving', status: 'Done', paidByAgentId: null },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, agentId: true },
      })
      if (!first) continue
      if (!dry) {
        const r = await prisma.customer.updateMany({
          where: { id: c.id, firstSavedAt: null },
          data: { firstSavedAt: first.createdAt, firstSavedAgentId: first.agentId },
        })
        stamped += r.count
      } else stamped++
    }
  }
  console.log(`${dry ? 'Would stamp' : 'Stamped'} ${stamped} customers`)
}
main().finally(() => prisma.$disconnect())
