// A report, described independently of PDF or Excel. Builders make one; renderers draw any of them.

export type Cell =
  | { t: 'text'; v: string; sub?: string; tone?: 'muted' | 'red' } // sub = grey ID printed after a name
  | { t: 'money'; v: number; signed?: boolean } // signed: shown as an outflow (−₦)
  | { t: 'int'; v: number; tone?: 'red' }
  | { t: 'pct'; v: number } // 0.084 → 8.4%
  | { t: 'change'; v: number | null } // fraction; null when there is nothing to compare with
  | { t: 'bar'; v: number } // 0..1

export type Column = { head: string; align: 'left' | 'right'; width?: number /* relative */ }
export type Tile = { label: string; value: string; note: string; dot?: 'cash' | 'online' }

export type Block =
  | { k: 'tiles'; hero: Tile; split?: { cash: number; online: number }; tiles: Tile[] }
  | { k: 'table'; title: string; note?: string; columns: Column[]; rows: Cell[][]; total?: Cell[]; empty: string; continues?: boolean }
  | { k: 'cols'; ratio: number[]; blocks: Block[] }
  | { k: 'bars'; title: string; note?: string; bars: { label: string; v: number; tone: 'normal' | 'pale' | 'peak' }[]; average: number; legend: string[] }
  | { k: 'profile'; name: string; id: string; line: string; rank: string }
  | { k: 'note'; title: string; text: string }
  | { k: 'pageBreak' }

export type Run = { text: string; bold?: boolean }
export type ReportKind = 'daily' | 'period' | 'redemption' | 'performance' | 'agent'

export type ReportModel = {
  kind: ReportKind
  title: string
  period: string
  scope: string
  finding: Run[]
  blocks: Block[]
  footnotes: string[]
}

export type RenderMeta = { reportNo: string; generatedBy: string; generatedAt: Date }

// Small constructors so builders read as data.
export const txt = (v: string, sub?: string, tone?: 'muted' | 'red'): Cell => ({ t: 'text', v, ...(sub ? { sub } : {}), ...(tone ? { tone } : {}) })
export const ngn = (v: number, signed?: boolean): Cell => ({ t: 'money', v, ...(signed ? { signed } : {}) })
export const int = (v: number, tone?: 'red'): Cell => ({ t: 'int', v, ...(tone ? { tone } : {}) })
export const pct = (v: number): Cell => ({ t: 'pct', v })
export const chg = (v: number | null): Cell => ({ t: 'change', v })
export const bar = (v: number): Cell => ({ t: 'bar', v })
export const L = (head: string, width?: number): Column => ({ head, align: 'left', ...(width ? { width } : {}) })
export const R = (head: string, width?: number): Column => ({ head, align: 'right', ...(width ? { width } : {}) })
