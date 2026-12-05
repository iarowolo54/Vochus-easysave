import ReportDownloads from './report-downloads'

// ?report=<kind>&agent=<id> preselects the picker (the agent page's Report button links here).
export default async function BusinessReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined)
  return <ReportDownloads initialReport={one(q.report)} initialAgent={one(q.agent)} />
}
