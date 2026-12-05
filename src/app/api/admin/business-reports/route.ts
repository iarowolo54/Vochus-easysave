// GET /api/admin/business-reports?kind=daily|period|redemption|performance|agent&from&to&agent&format=pdf|xlsx
// Builds one designed report (PDF or Excel) from live data. Read-only apart from the audit line.
import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/admin-guard'
import { logAudit } from '@/lib/audit'
import { prisma } from '@/lib/prisma'
import { buildDaily } from '@/lib/reports/build-daily'
import { buildPeriod } from '@/lib/reports/build-period'
import { buildAgent, buildPerformance } from '@/lib/reports/build-performance'
import { buildRedemption } from '@/lib/reports/build-redemption'
import { loadReportRows } from '@/lib/reports/load'
import type { ReportModel } from '@/lib/reports/model'
import { renderPdf } from '@/lib/reports/pdf'
import { fileName, newReportNo, parseReportRequest, type ReportRequest } from '@/lib/reports/request'
import type { ReportRows } from '@/lib/reports/rows'
import { renderXlsx } from '@/lib/reports/xlsx'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function build(req: ReportRequest, rows: ReportRows): ReportModel {
  switch (req.kind) {
    case 'daily': return buildDaily(rows)
    case 'period': return buildPeriod(rows)
    case 'redemption': return buildRedemption(rows)
    case 'performance': return buildPerformance(rows)
    case 'agent': return buildAgent(rows, req.agentId as string)
  }
}

export async function GET(request: Request) {
  const guard = await requirePermission('business-reports', 'view')
  if (!guard.ok) return guard.response

  const parsed = parseReportRequest(new URL(request.url).searchParams)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const req = parsed.req

  if (req.agentId) {
    const agent = await prisma.agent.findUnique({ where: { id: req.agentId }, select: { id: true } })
    if (!agent) return NextResponse.json({ error: 'Agent not found' }, { status: 404 })
  }

  const now = new Date()
  const reportNo = newReportNo(now)
  try {
    const rows = await loadReportRows(prisma, req.range, req.agentId, now)
    const model = build(req, rows)
    const meta = { reportNo, generatedBy: guard.actor.name, generatedAt: now }
    const body = req.format === 'pdf' ? await renderPdf(model, meta) : await renderXlsx(model, meta)

    await logAudit({
      action: 'report_downloaded', entity: 'report', entityId: reportNo,
      details: JSON.stringify({ kind: req.kind, from: req.range.from, to: req.range.to, agentId: req.agentId ?? null, format: req.format }),
      actorType: guard.actor.type, actorId: guard.actor.id, actorName: guard.actor.name,
    })

    return new Response(new Uint8Array(body), {
      headers: {
        'Content-Type': req.format === 'pdf' ? 'application/pdf' : XLSX,
        'Content-Disposition': `attachment; filename="${fileName(req, reportNo)}"`,
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    console.error('[business-reports] build failed', req.kind, e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'The report couldn’t be made. Try again.' }, { status: 500 })
  }
}
