// Draws any ReportModel as an A4 PDF in the agreed design (https://claude.ai/artifact/6D2SByYVukSZFw1dyfptH1):
// top strip with the Vochus mark on every page, title + finding + tiles on page 1, sections below, footer with
// "Page X of Y" on every page. Long tables carry on across pages with their header repeated.
import { join } from 'node:path'
import PDFDocument from 'pdfkit'
import { cellText, watDateTime } from './format'
import type { Block, Cell, Column, RenderMeta, ReportModel, Tile } from './model'

const C = {
  green: '#17783a', greenDark: '#125e2d', ink: '#0f2a1d', muted: '#5e6b64', faint: '#8b948f', rule: '#e4e7e2', rowRule: '#eceee9',
  head: '#f3f5f2', total: '#e7f3ea', red: '#b42318', navy: '#24407c', lime: '#9bd04f', amber: '#93500c', pale: '#a9d5b5', track: '#eceee9', white: '#ffffff',
}
const W = 595.28
const H = 841.89
const M = 36 // side margin
const X1 = W - M
const CW = X1 - M
const BOTTOM = H - 40 // content must end above the footer
const GAP = 15 // between sections
const ROW = 14
const HEAD = 16

const FONT_DIR = join(process.cwd(), 'src', 'assets', 'reports', 'fonts')
const FONTS = { R: 'Inter-Regular.ttf', S: 'Inter-SemiBold.ttf', B: 'Inter-Bold.ttf' } as const
type FontKey = keyof typeof FONTS

// The Vochus mark (public/brand/logo-mark.svg, viewBox 248×216) in flat logo colours.
const LOGO: [string, string][] = [
  ['#5DB043', 'M133 36 Q140 20 160 20 L198 20 L127 197 Q123 206 110 206 L97 206 Q85 206 81 195 L72 167 Q70 160 77 158 L86 154 L107 100 Z'],
  ['#2A4A8A', 'M6 9 L42 9 Q67 11 77 30 L107 100 L86 154 Q78 166 69 156 Z'],
  ['#6CB846', 'M176 84 L199 52 Q203 47 211 48 L212 58 L185 83 Z'],
  ['#6CB846', 'M173 94 L214 63 Q220 59 226 61 L225 75 L196 89 L180 95 Z'],
  ['#6CB846', 'M171 98 L222 81 Q232 77 238 80 L238 97 Z'],
  ['#17783A', 'M171 101 L231 101 Q238 101 238 108 L238 192 Q238 210 220 210 L139 210 Q125 210 129 199 Z'],
  ['#FFFFFF', 'M214 134 L240 134 L240 172 L214 172 Q196 172 196 153 Q196 134 214 134 Z'],
  ['#1D8C43', 'M214 139 L238 139 L238 167 L214 167 Q201 167 201 153 Q201 139 214 139 Z'],
]

type Doc = PDFKit.PDFDocument
type Table = Extract<Block, { k: 'table' }>

class Writer {
  y = 0
  constructor(private doc: Doc, private model: ReportModel, private meta: RenderMeta) {}

  t(font: FontKey, size: number, color: string) {
    this.doc.font(font).fontSize(size).fillColor(color)
    return this.doc
  }

  /** Shorten to fit `width` on one line, ending in an ellipsis. Assumes the font is already set. */
  fit(s: string, width: number): string {
    if (width <= 0) return ''
    if (this.doc.widthOfString(s) <= width) return s
    let lo = 0
    let hi = s.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (this.doc.widthOfString(`${s.slice(0, mid).trimEnd()}…`) <= width) lo = mid
      else hi = mid - 1
    }
    return lo > 0 ? `${s.slice(0, lo).trimEnd()}…` : ''
  }

  /** One line of text, never wrapped: shortened with an ellipsis when it doesn't fit. */
  text(s: string, x: number, y: number, width: number, o: { font?: FontKey; size?: number; color?: string; align?: 'left' | 'right' | 'center' } = {}) {
    this.t(o.font ?? 'R', o.size ?? 8, o.color ?? C.ink)
    const line = this.fit(s, width)
    if (line) this.doc.text(line, x, y, { width: width + 1, align: o.align ?? 'left', lineBreak: false })
  }

  topStrip() {
    const d = this.doc
    d.save().translate(M, 22).scale(26 / 248)
    for (const [fill, p] of LOGO) d.path(p).fill(fill)
    d.circle(213, 153, 5.5).fill('#FFFFFF')
    d.restore()
    this.text('Vochus EasySave', M + 32, 24, 200, { font: 'B', size: 10 })
    this.text('Savings report', M + 32, 37, 200, { size: 7, color: C.muted })
    this.text(`Report ${this.meta.reportNo}`, X1 - 200, 24, 200, { size: 7, color: C.muted, align: 'right' })
    this.text('Confidential', X1 - 200, 34, 200, { size: 7, color: C.muted, align: 'right' })
    d.moveTo(M, 52).lineTo(X1, 52).lineWidth(0.75).strokeColor(C.rule).stroke()
    this.y = 64
  }

  newPage() {
    this.doc.addPage({ size: 'A4', margin: 0 })
    this.topStrip()
  }

  ensure(h: number) {
    if (this.y + h > BOTTOM) this.newPage()
  }

  titleBlock() {
    const m = this.model
    this.text(m.title, M, this.y, CW, { font: 'B', size: 19.5 })
    this.y += 26
    const d = this.t('S', 9, C.ink)
    d.text(m.period, M, this.y, { continued: true, lineBreak: false })
    this.t('R', 9, C.muted).text(`  ·  ${m.scope}`, { lineBreak: false })
    this.y += 16
    const width = Math.min(CW, 470)
    this.t('R', 9, C.ink)
    const plain = m.finding.map((r) => r.text).join('')
    const h = this.doc.heightOfString(plain, { width, lineGap: 2 })
    m.finding.forEach((r, i) => {
      this.t(r.bold ? 'B' : 'R', 9, C.ink)
      const last = i === m.finding.length - 1
      if (i === 0) this.doc.text(r.text, M, this.y, { width, lineGap: 2, continued: !last })
      else this.doc.text(r.text, { width, lineGap: 2, continued: !last })
    })
    this.y += h + GAP
  }

  tiles(b: Extract<Block, { k: 'tiles' }>) {
    const h = b.split ? 84 : 66
    this.ensure(h)
    const weights = [1.4, ...b.tiles.map(() => 1)]
    const gap = 9
    const unit = (CW - gap * (weights.length - 1)) / weights.reduce((a, v) => a + v, 0)
    let x = M
    weights.forEach((w, i) => {
      const width = unit * w
      if (i === 0) this.hero(b.hero, b.split, x, width, h)
      else this.tile(b.tiles[i - 1], x, width, h)
      x += width + gap
    })
    this.y += h + GAP
  }

  hero(t: Tile, split: { cash: number; online: number } | undefined, x: number, w: number, h: number) {
    const d = this.doc
    const y = this.y
    d.roundedRect(x, y, w, h, 7).fill(C.green)
    this.text(t.label, x + 12, y + 10, w - 24, { font: 'S', size: 8, color: '#d6eadb' })
    this.text(t.value, x + 12, y + 21, w - 24, { font: 'B', size: 21, color: C.white })
    this.text(t.note, x + 12, y + 47, w - 24, { size: 7.5, color: '#e3f1e7' })
    if (split) {
      const by = y + 62
      const bw = w - 24
      d.roundedRect(x + 12, by, bw, 4.5, 2.25).fill('#4f9a68')
      if (split.cash > 0) d.roundedRect(x + 12, by, (bw * split.cash) / 100, 4.5, 2.25).fill(C.white)
      if (split.online > 0) d.roundedRect(x + 12 + (bw * split.cash) / 100, by, (bw * split.online) / 100, 4.5, 2.25).fill(C.lime)
      this.text(`Cash ${split.cash}%`, x + 12, by + 8, bw / 2, { size: 7, color: '#e3f1e7' })
      this.text(`Online ${split.online}%`, x + 12 + bw / 2, by + 8, bw / 2, { size: 7, color: '#e3f1e7', align: 'right' })
    }
  }

  tile(t: Tile, x: number, w: number, h: number) {
    const d = this.doc
    const y = this.y
    d.roundedRect(x, y, w, h, 7).lineWidth(0.75).strokeColor(C.rule).stroke()
    // Label, figure and note as one block, centred in the tile: tiles share the hero's height, which grows
    // with the cash/online bar, so a top-pinned block would leave an empty band at the bottom.
    const size = h >= 80 ? 17 : 14.5
    const lh = (s: number) => s * 1.21
    const block = lh(8) + 5 + lh(size) + 4 + lh(7.5)
    let ty = y + (h - block) / 2
    let lx = x + 12
    if (t.dot) {
      d.circle(lx + 3, ty + lh(8) / 2, 3).fill(t.dot === 'cash' ? C.green : C.navy)
      lx += 11
    }
    this.text(t.label, lx, ty, x + w - 12 - lx, { font: 'S', size: 8, color: C.muted })
    ty += lh(8) + 5
    this.text(t.value, x + 12, ty, w - 24, { font: 'B', size })
    ty += lh(size) + 4
    this.text(t.note, x + 12, ty, w - 24, { size: 7.5, color: C.muted })
  }

  sectionHead(title: string, note: string | undefined, x: number, w: number) {
    this.t('B', 10, C.ink)
    const tw = Math.min(w, this.doc.widthOfString(title) + 1)
    this.text(title, x, this.y, tw, { font: 'B', size: 10 })
    if (note && w - tw > 40) this.text(note, x + tw + 12, this.y + 2, w - tw - 12, { size: 7, color: C.muted, align: 'right' })
    this.y += 16
  }

  widths(cols: Column[], w: number): number[] {
    const total = cols.reduce((a, c) => a + (c.width ?? 1), 0)
    return cols.map((c) => (w * (c.width ?? 1)) / total)
  }

  headRow(cols: Column[], ws: number[], x: number, w: number) {
    this.doc.rect(x, this.y, w, HEAD).fill(C.head)
    let cx = x
    cols.forEach((c, i) => {
      this.text(c.head, cx + 5, this.y + 4.5, ws[i] - 10, { font: 'S', size: 7, color: C.muted, align: c.align })
      cx += ws[i]
    })
    this.y += HEAD
  }

  cell(c: Cell, x: number, y: number, w: number, align: 'left' | 'right', bold: boolean) {
    const font: FontKey = bold ? 'B' : 'R'
    if (c.t === 'bar') {
      this.doc.roundedRect(x + 5, y + 4, w - 10, 5, 2.5).fill(C.track)
      if (c.v > 0) this.doc.roundedRect(x + 5, y + 4, Math.max(5, (w - 10) * Math.min(1, c.v)), 5, 2.5).fill(C.green)
      return
    }
    const red = (c.t === 'text' || c.t === 'int') && c.tone === 'red'
    const muted = c.t === 'text' && c.tone === 'muted'
    const color = red ? C.red : muted ? C.muted : C.ink
    if (c.t === 'text' && c.sub && align === 'left') {
      this.t(red ? 'S' : font, 8, color)
      const main = Math.min(this.doc.widthOfString(c.v), w - 10)
      this.text(c.v, x + 5, y + 3.5, main + 1, { font, color })
      this.text(c.sub, x + 5 + main + 4, y + 4, Math.max(0, w - 14 - main), { size: 7, color: C.faint })
      return
    }
    this.text(cellText(c), x + 5, y + 3.5, w - 10, { font: red ? 'S' : font, color, align })
  }

  row(cells: Cell[], cols: Column[], ws: number[], x: number, w: number, total: boolean) {
    if (total) this.doc.rect(x, this.y, w, ROW + 1).fill(C.total)
    let cx = x
    cells.forEach((c, i) => {
      this.cell(c, cx, this.y + (total ? 0.5 : 0), ws[i], cols[i].align, total)
      cx += ws[i]
    })
    if (!total) this.doc.moveTo(x, this.y + ROW).lineTo(x + w, this.y + ROW).lineWidth(0.5).strokeColor(C.rowRule).stroke()
    this.y += total ? ROW + 1 : ROW
  }

  tableHeight(b: Table): number {
    return 16 + (b.rows.length === 0 ? 16 : HEAD + b.rows.length * ROW + (b.total ? ROW + 1 : 0))
  }

  table(b: Table, x = M, w = CW) {
    const ws = this.widths(b.columns, w)
    const full = this.tableHeight(b)
    // A table that fits on one page never splits; one that can't, starts here with at least a few rows.
    if (full <= BOTTOM - 64) this.ensure(full)
    else this.ensure(16 + HEAD + ROW * 4)
    this.sectionHead(b.title, b.note, x, w)
    if (b.rows.length === 0) {
      this.text(b.empty, x, this.y + 2, w, { color: C.muted })
      this.y += 16
      return
    }
    this.headRow(b.columns, ws, x, w)
    for (const r of b.rows) {
      if (this.y + ROW > BOTTOM) {
        this.newPage()
        this.text(`${b.title} (continued)`, x, this.y, w, { font: 'B', size: 10 })
        this.y += 16
        this.headRow(b.columns, ws, x, w)
      }
      this.row(r, b.columns, ws, x, w, false)
    }
    if (b.total) {
      if (this.y + ROW + 1 > BOTTOM) this.newPage()
      this.row(b.total, b.columns, ws, x, w, true)
    }
  }

  cols(b: Extract<Block, { k: 'cols' }>) {
    const tables = b.blocks.filter((x): x is Table => x.k === 'table')
    const tallest = Math.max(...tables.map((t) => this.tableHeight(t)))
    if (tables.length !== b.blocks.length || tallest > BOTTOM - 64) {
      for (const x of b.blocks) this.block(x)
      return
    }
    this.ensure(tallest)
    const gap = 18
    const total = b.ratio.reduce((a, v) => a + v, 0)
    const unit = (CW - gap * (tables.length - 1)) / total
    const top = this.y
    let x = M
    let end = top
    tables.forEach((t, i) => {
      const w = unit * (b.ratio[i] ?? 1)
      this.y = top
      this.table(t, x, w)
      end = Math.max(end, this.y)
      x += w + gap
    })
    this.y = end + GAP
  }

  bars(b: Extract<Block, { k: 'bars' }>) {
    const chartH = 92
    this.ensure(16 + chartH + 30)
    this.sectionHead(b.title, b.note, M, CW)
    const d = this.doc
    const top = this.y + 4
    const base = top + chartH
    const max = Math.max(1, ...b.bars.map((x) => x.v)) * 1.08
    const n = Math.max(1, b.bars.length)
    const step = CW / n
    const bw = Math.max(1, step - Math.min(3, step * 0.25))
    const sparse = n > 14
    b.bars.forEach((bar, i) => {
      const h = (bar.v / max) * chartH
      const bx = M + i * step
      if (h > 0) d.rect(bx, base - h, bw, h).fill(bar.tone === 'peak' ? C.ink : bar.tone === 'pale' ? C.pale : C.green)
      if (!sparse || i === 0 || i === n - 1 || (i + 1) % 7 === 0) this.text(bar.label, bx - 4, base + 3, bw + 8, { size: 6.5, color: C.faint, align: 'center' })
    })
    d.moveTo(M, base).lineTo(X1, base).lineWidth(0.5).strokeColor('#cdd3cb').stroke()
    if (b.average > 0) {
      const ay = base - (b.average / max) * chartH
      d.moveTo(M, ay).lineTo(X1, ay).dash(2, { space: 2 }).lineWidth(0.75).strokeColor(C.amber).stroke().undash()
    }
    this.y = base + 14
    this.text(b.legend.join('     '), M, this.y, CW, { size: 7, color: C.muted })
    this.y += 12 + GAP
  }

  profile(b: Extract<Block, { k: 'profile' }>) {
    this.ensure(52)
    const d = this.doc
    const y = this.y
    d.roundedRect(M, y, CW, 46, 7).fill(C.head)
    d.circle(M + 31, y + 23, 16).fill('#cfe7d6')
    const initials = b.name.split(/\s+/).map((p) => p[0] ?? '').join('').slice(0, 2).toUpperCase()
    this.text(initials, M + 15, y + 18, 32, { font: 'B', size: 10, color: C.greenDark, align: 'center' })
    this.text(b.name, M + 56, y + 11, CW - 200, { font: 'B', size: 12 })
    this.text(b.line, M + 56, y + 28, CW - 200, { size: 7.5, color: C.muted })
    this.text('Rank by amount collected', X1 - 160, y + 10, 148, { size: 7, color: C.muted, align: 'right' })
    this.text(b.rank, X1 - 160, y + 21, 148, { font: 'B', size: 14, align: 'right' })
    this.y += 46 + GAP
  }

  note(b: Extract<Block, { k: 'note' }>) {
    const width = CW
    this.t('R', 7.5, C.muted)
    const h = this.doc.heightOfString(`${b.title} ${b.text}`, { width, lineGap: 1.5 })
    this.ensure(h + 12)
    this.doc.moveTo(M, this.y).lineTo(X1, this.y).lineWidth(0.5).strokeColor(C.rowRule).stroke()
    this.y += 7
    this.t('B', 7.5, C.ink).text(`${b.title} `, M, this.y, { width, lineGap: 1.5, continued: true })
    this.t('R', 7.5, C.muted).text(b.text, { width, lineGap: 1.5 })
    this.y += h + GAP
  }

  block(b: Block) {
    switch (b.k) {
      case 'tiles': return this.tiles(b)
      case 'table': this.table(b); this.y += GAP; return
      case 'cols': return this.cols(b)
      case 'bars': return this.bars(b)
      case 'profile': return this.profile(b)
      case 'note': return this.note(b)
      case 'pageBreak': return this.newPage()
    }
  }

  footnotes() {
    for (const f of this.model.footnotes) {
      this.ensure(12)
      this.text(f, M, this.y, CW, { size: 7, color: C.muted })
      this.y += 11
    }
  }

  footers() {
    const range = this.doc.bufferedPageRange()
    for (let i = range.start; i < range.start + range.count; i++) {
      this.doc.switchToPage(i)
      this.doc.moveTo(M, H - 30).lineTo(X1, H - 30).lineWidth(0.5).strokeColor(C.rule).stroke()
      this.text(`Generated by ${this.meta.generatedBy} · ${watDateTime(this.meta.generatedAt)} · All times WAT · Amounts in naira`, M, H - 24, CW * 0.7, { size: 6.5, color: C.muted })
      this.text(`${this.meta.reportNo} · Page ${i - range.start + 1} of ${range.count}`, M + CW * 0.6, H - 24, CW * 0.4, { size: 6.5, color: C.muted, align: 'right' })
    }
  }

  run() {
    this.topStrip()
    this.titleBlock()
    for (const b of this.model.blocks) this.block(b)
    this.footnotes()
    this.footers()
  }
}

export async function renderPdf(model: ReportModel, meta: RenderMeta, opts: { compress?: boolean } = {}): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 0, bufferPages: true, compress: opts.compress ?? true,
    info: { Title: `${model.title} — ${model.period} (${meta.reportNo})`, Author: 'Vochus EasySave', Subject: model.scope, Creator: 'Vochus EasySave', Keywords: meta.reportNo },
  })
  for (const [k, file] of Object.entries(FONTS)) doc.registerFont(k, join(FONT_DIR, file))
  const chunks: Buffer[] = []
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  new Writer(doc, model, meta).run()
  doc.end()
  return done
}
