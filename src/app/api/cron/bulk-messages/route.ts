import { NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/cron-auth'
import { runDueOnce } from '@/lib/bulk-send'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Every minute from cron with the CRON_SECRET bearer: starts scheduled bulk sends that are due and finishes any send a
// restart interrupted. Safe to overlap with the run the admin route starts; see src/lib/bulk-send.ts.
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const r = await runDueOnce()
    return NextResponse.json(r ?? { busy: true })
  } catch (e) {
    console.error('[cron/bulk-messages] run failed:', e instanceof Error ? e.message : 'unknown error')
    return NextResponse.json({ error: 'Run failed' }, { status: 500 })
  }
}
