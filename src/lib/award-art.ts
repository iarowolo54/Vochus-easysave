// Agent of the Month artwork: the Star Achiever flyer (1080×1350) and the Certificate (A4 landscape), drawn at 2× and
// saved as JPEG. A port of the client's drawFlyer / drawCert (agent-award-dev-spec.html) onto @napi-rs/canvas, kept as
// close to the original as possible so the output matches their templates. Server only.
import { join } from 'node:path'
import { createCanvas, GlobalFonts, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas'
import { monthLabel } from '@/lib/agent-award-rules'

export type ArtData = {
  name: string
  agentCode: string
  location: string
  count: number
  period: string
  brand: string
  signatory: string
  email: string
  phone: string
  /** e.g. "1 November 2026". */
  issued: string
  /** Agent photo as a data URL; null or unreadable → initials. */
  photo: string | null
  /** Signature as a data URL; null → the built-in signature. */
  signature: string | null
}

/** Fonts and the built-in signature. Under src/ because the deploy ships src (not a top-level assets folder). */
export const ART_ASSETS = join(process.cwd(), 'src', 'assets', 'award')
const FONTS: [string, string][] = [
  ['PlayfairDisplay.ttf', 'Playfair Display'], ['PlayfairDisplay-Italic.ttf', 'Playfair Display'],
  ['Poppins-Regular.ttf', 'Poppins'], ['Poppins-Medium.ttf', 'Poppins'], ['Poppins-SemiBold.ttf', 'Poppins'], ['Poppins-Bold.ttf', 'Poppins'],
]
let fontsReady = false
/** Registers the fonts once. Returns the files that failed to load (they would silently fall back to plain fonts). */
export function registerArtFonts(): string[] {
  const failed = FONTS.filter(([file, family]) => !GlobalFonts.registerFromPath(join(ART_ASSETS, 'fonts', file), family)).map(([file]) => file)
  if (failed.length) console.error('[award-art] fonts missing', failed.join(', '))
  fontsReady = failed.length === 0
  return failed
}
function registerFonts() { if (!fontsReady) registerArtFonts() }

/** Loads a picture from a PNG/JPEG/WebP data URL only. Anything else (a path, a web address, SVG) is never handed to
 *  loadImage, which would read files or fetch URLs. */
export async function artImage(src: string | null): Promise<Image | null> {
  const m = src ? /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(src) : null
  if (!m) return null
  try {
    return await loadImage(Buffer.from(m[2], 'base64'))
  } catch {
    return null
  }
}
const image = artImage

type Ctx = SKRSContext2D
const GOLD = '#F5C542', CREAM = '#FFF8E7'
const SERIF = "'Playfair Display', Georgia, serif", SANS = 'Poppins, sans-serif'
const STAR_PTS = [[50, 5], [61, 38], [96, 38], [68, 59], [79, 92], [50, 72], [21, 92], [32, 59], [4, 38], [39, 38]]

function star(ctx: Ctx, cx: number, cy: number, size: number, fill: string) {
  ctx.beginPath()
  STAR_PTS.forEach((p, i) => { const x = cx + (p[0] - 50) / 100 * size, y = cy + (p[1] - 50) / 100 * size; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) })
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill()
}
function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath()
}
function spacedWidth(ctx: Ctx, t: string, sp: number) { let w = 0; for (const ch of t) w += ctx.measureText(ch).width + sp; return w - sp }
function spaced(ctx: Ctx, t: string, x: number, y: number, sp: number, align: 'left' | 'center' | 'right') {
  const w = spacedWidth(ctx, t, sp)
  let sx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  for (const ch of t) { ctx.fillText(ch, sx, y); sx += ctx.measureText(ch).width + sp }
  return w
}
function wrap(ctx: Ctx, text: string, maxW: number) {
  const lines: string[] = []; let cur = ''
  text.split(' ').forEach(w => { const t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w } else cur = t })
  lines.push(cur); return lines
}
function drawRich(ctx: Ctx, segs: { t: string; b: boolean }[], cx: number, y0: number, maxW: number, lh: number, size: number, color: string) {
  const font = (b: boolean) => (b ? 600 : 400) + ' ' + size + 'px ' + SANS
  const toks: { word: string; b: boolean; sp: boolean }[] = []
  let pend = false
  segs.forEach(s => { const re = /(\s*)(\S+)/g; let m: RegExpExecArray | null, first = true; while ((m = re.exec(s.t))) { toks.push({ word: m[2], b: s.b, sp: m[1].length > 0 || (first && pend) }); first = false } pend = /\s$/.test(s.t) })
  ctx.font = font(false); const sw = ctx.measureText(' ').width
  const lines: { toks: { word: string; b: boolean; w: number; lead: number }[]; w: number }[] = []
  let cur: { word: string; b: boolean; w: number; lead: number }[] = [], cw = 0
  toks.forEach(t => {
    ctx.font = font(t.b); const w = ctx.measureText(t.word).width
    if (cur.length && cw + (t.sp ? sw : 0) + w > maxW) { lines.push({ toks: cur, w: cw }); cur = []; cw = 0 }
    const lead = cur.length && t.sp ? sw : 0
    cur.push({ word: t.word, b: t.b, w, lead }); cw += lead + w
  })
  lines.push({ toks: cur, w: cw })
  ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
  lines.forEach((ln, i) => { let x = cx - ln.w / 2; ln.toks.forEach(t => { ctx.font = font(t.b); x += t.lead; ctx.fillText(t.word, x, y0 + i * lh); x += t.w }) })
}
function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') }

/** The flyer's stat card text beside the big number. Says "started saving", which is what the count is. */
export function flyerStatLines(period: string, network: string): [string, string, string] {
  return ['Customers started saving', 'in ' + monthLabel(period) + ', the most of any', 'agent in the ' + network + ' network']
}

/** The certificate's citation, in plain and bold pieces. */
export function certificateSentence(count: number, period: string, network: string): { t: string; b: boolean }[] {
  return [
    { t: 'For outstanding performance as ', b: false }, { t: 'Agent of the Month, ' + monthLabel(period), b: true },
    { t: ', with ', b: false }, { t: count + ' customers', b: true },
    { t: ' who started saving, the most of any agent in the ' + network + ' network.', b: false },
  ]
}

/** Measures text at a font size (in the real drawing: the canvas with that font set). */
export type Measure = (text: string, size: number) => number

/**
 * Fits a name in its space. Full size on one line while it fits down to `minOneLine`; a longer name goes onto two
 * lines split where they're most even, at up to `maxTwoLine`; only a name that can't wrap shrinks further, to `min`.
 */
export function fitName(name: string, measure: Measure, o: { maxWidth: number; max: number; minOneLine: number; maxTwoLine: number; min: number }): { lines: string[]; size: number } {
  for (let size = o.max; size >= o.minOneLine; size -= 2) if (measure(name, size) <= o.maxWidth) return { lines: [name], size }
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    let best: string[] = []
    let bestW = Infinity
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')]
      const w = Math.max(measure(pair[0], 1), measure(pair[1], 1))
      if (w < bestW) { bestW = w; best = pair }
    }
    for (let size = o.maxTwoLine; size >= o.min; size -= 2) if (best.every(l => measure(l, size) <= o.maxWidth)) return { lines: best, size }
  }
  for (let size = o.minOneLine; size >= o.min; size -= 2) if (measure(name, size) <= o.maxWidth) return { lines: [name], size }
  return { lines: [name], size: o.min }
}

/** Fits one line of small text: shrinks to `min`, then cuts it with "…". */
export function fitText(text: string, measure: Measure, o: { maxWidth: number; max: number; min: number }): { text: string; size: number } {
  for (let size = o.max; size >= o.min; size -= 1) if (measure(text, size) <= o.maxWidth) return { text, size }
  let t = text
  while (t.length > 1 && measure(t.trimEnd() + '…', o.min) > o.maxWidth) t = t.slice(0, -1)
  return { text: t.trimEnd() + '…', size: o.min }
}

export async function renderFlyer(d: ArtData): Promise<Buffer> {
  registerFonts()
  const photo = await image(d.photo)
  const c = createCanvas(2160, 2700)
  const ctx = c.getContext('2d'); ctx.scale(2, 2)
  const W = 1080, H = 1350
  const net = d.brand.replace(/^Vochus\s+/i, '')
  const g = ctx.createRadialGradient(540, 486, 0, 540, 486, 1019)
  g.addColorStop(0, '#17704F'); g.addColorStop(0.52, '#0A3B2C'); g.addColorStop(1, '#06261C')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = 'rgba(245,197,66,0.09)'
  for (let i = 0; i < 30; i++) { const a0 = (i * 12 - 90) * Math.PI / 180, a1 = (i * 12 + 6 - 90) * Math.PI / 180; ctx.beginPath(); ctx.moveTo(540, 486); ctx.arc(540, 486, 2000, a0, a1); ctx.closePath(); ctx.fill() }
  const conf = (type: 'c' | 'r', x: number, y: number, w: number, h: number, rot: number, col: string) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot * Math.PI / 180); ctx.fillStyle = col
    if (type === 'c') { ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, 7); ctx.fill() } else ctx.fillRect(-w / 2, -h / 2, w, h)
    ctx.restore()
  }
  conf('c', 79, 199, 18, 18, 0, GOLD); conf('r', 136, 534, 12, 28, 35, CREAM); conf('r', 103, 407, 14, 14, 45, GOLD); conf('c', 195, 155, 10, 10, 0, CREAM)
  conf('r', 992, 208, 16, 16, 45, GOLD); conf('r', 934, 574, 12, 28, -30, GOLD); conf('c', 971, 429, 18, 18, 0, CREAM); conf('c', 875, 165, 10, 10, 0, GOLD)
  // header
  ctx.fillStyle = GOLD; ctx.font = '600 24px ' + SANS; spaced(ctx, d.brand.toUpperCase(), 64, 78, 6, 'left')
  ctx.fillStyle = CREAM; ctx.font = '500 22px ' + SANS; spaced(ctx, 'AGENT RECOGNITION', 1016, 78, 4, 'right')
  // stars
  star(ctx, 448, 172, 56, GOLD); star(ctx, 632, 172, 56, GOLD); star(ctx, 540, 158, 84, GOLD)
  // title
  ctx.fillStyle = CREAM; ctx.font = '900 96px ' + SERIF; spaced(ctx, 'STAR ACHIEVER', 540, 277, 1, 'center')
  ctx.fillStyle = GOLD; ctx.font = '600 30px ' + SANS; spaced(ctx, ('AGENT OF THE MONTH · ' + monthLabel(d.period)).toUpperCase(), 540, 357, 8, 'center')
  // photo ring
  ctx.beginPath(); ctx.arc(540, 562, 160, 0, 7); ctx.fillStyle = GOLD; ctx.fill()
  const pg = ctx.createRadialGradient(492, 498, 0, 492, 498, 240); pg.addColorStop(0, '#1F8A62'); pg.addColorStop(1, '#0E4A37')
  ctx.beginPath(); ctx.arc(540, 562, 148, 0, 7); ctx.fillStyle = pg; ctx.fill()
  if (photo) {
    ctx.save(); ctx.beginPath(); ctx.arc(540, 562, 148, 0, 7); ctx.clip()
    const s = Math.max(296 / photo.width, 296 / photo.height), w = photo.width * s, h = photo.height * s
    ctx.drawImage(photo, 540 - w / 2, 562 - h / 2, w, h); ctx.restore()
  } else { ctx.fillStyle = CREAM; ctx.font = '800 130px ' + SERIF; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(initials(d.name), 540, 568) }
  ctx.beginPath(); ctx.arc(654, 666, 52, 0, 7); ctx.fillStyle = '#0A3B2C'; ctx.fill()
  ctx.beginPath(); ctx.arc(654, 666, 46, 0, 7); ctx.fillStyle = GOLD; ctx.fill(); star(ctx, 654, 666, 48, '#0A3B2C')
  // name
  // Name: one line, or two for a long name (they sit between the photo badge and the chips).
  const nameFit = fitName(d.name, (t, sz) => { ctx.font = '800 ' + sz + 'px ' + SERIF; return ctx.measureText(t).width }, { maxWidth: 900, max: 78, minOneLine: 56, maxTwoLine: 46, min: 30 })
  ctx.font = '800 ' + nameFit.size + 'px ' + SERIF; ctx.fillStyle = CREAM; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const nameLh = nameFit.size * 1.08
  const nameY = nameFit.lines.length > 1 ? 778 : 787 // two lines sit a little higher, clear of the chips
  nameFit.lines.forEach((ln, i) => ctx.fillText(ln, 540, nameY + (i - (nameFit.lines.length - 1) / 2) * nameLh, 960))
  // chips
  ctx.font = '700 24px ' + SANS; const w1 = spacedWidth(ctx, d.agentCode, 2) + 56
  // Location chip: shrinks, then is cut with "…", so both chips stay inside 900px.
  const loc = fitText(d.location.toUpperCase(), (t, sz) => { ctx.font = '600 ' + sz + 'px ' + SANS; return spacedWidth(ctx, t, 2) }, { maxWidth: 900 - w1 - 16 - 60, max: 24, min: 18 })
  const locT = loc.text; ctx.font = '600 ' + loc.size + 'px ' + SANS; const w2 = spacedWidth(ctx, locT, 2) + 60
  const x0 = 540 - (w1 + 16 + w2) / 2
  rr(ctx, x0, 842, w1, 60, 30); ctx.fillStyle = GOLD; ctx.fill()
  ctx.fillStyle = '#06261C'; ctx.font = '700 24px ' + SANS; spaced(ctx, d.agentCode, x0 + w1 / 2, 872, 2, 'center')
  rr(ctx, x0 + w1 + 17, 843, w2 - 2, 58, 29); ctx.strokeStyle = GOLD; ctx.lineWidth = 2; ctx.stroke()
  ctx.fillStyle = CREAM; ctx.font = '600 ' + loc.size + 'px ' + SANS; spaced(ctx, locT, x0 + w1 + 16 + w2 / 2, 872, 2, 'center')
  // stat card
  rr(ctx, 65, 926, 950, 194, 28); ctx.fillStyle = 'rgba(6,38,28,0.72)'; ctx.fill(); ctx.strokeStyle = GOLD; ctx.lineWidth = 2; ctx.stroke()
  ctx.font = '900 150px ' + SERIF; const nTxt = String(d.count), nW = ctx.measureText(nTxt).width
  const [l1, l2, l3] = flyerStatLines(d.period, net)
  ctx.font = '700 38px ' + SANS; const l1W = ctx.measureText(l1).width
  ctx.font = '500 24px ' + SANS; const tW = Math.max(l1W, ctx.measureText(l2).width, ctx.measureText(l3).width)
  let sx = 540 - (nW + 36 + tW) / 2
  ctx.fillStyle = GOLD; ctx.font = '900 150px ' + SERIF; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(nTxt, sx, 1026)
  sx += nW + 36
  ctx.fillStyle = CREAM; ctx.font = '700 38px ' + SANS; ctx.fillText(l1, sx, 988)
  ctx.font = '500 24px ' + SANS; ctx.fillText(l2, sx, 1031); ctx.fillText(l3, sx, 1062)
  // message
  ctx.font = '500 27px ' + SANS; ctx.fillStyle = CREAM; ctx.textAlign = 'center'
  wrap(ctx, 'Congratulations on an outstanding performance! Thank you for bringing your community into the ' + net + ' family.', 880).forEach((ln, i) => ctx.fillText(ln, 540, 1163 + i * 39))
  // footer
  ctx.fillStyle = 'rgba(245,197,66,0.55)'; ctx.fillRect(64, 1245, 952, 2)
  ctx.font = '500 21px ' + SANS; const eW = ctx.measureText(d.email).width, pW = ctx.measureText(d.phone).width
  let fx = 540 - (eW + 36 + 22 + 36 + pW) / 2
  ctx.fillStyle = CREAM; ctx.textAlign = 'left'; ctx.fillText(d.email, fx, 1284); fx += eW + 36; star(ctx, fx + 11, 1284, 22, GOLD); fx += 22 + 36; ctx.fillStyle = CREAM; ctx.fillText(d.phone, fx, 1284)
  return c.encode('jpeg', 95)
}

export async function renderCertificate(d: ArtData): Promise<Buffer> {
  registerFonts()
  const sig = (await image(d.signature)) ?? (await loadImage(join(ART_ASSETS, 'signature.png')))
  const c = createCanvas(2246, 1588)
  const ctx = c.getContext('2d'); ctx.scale(2, 2)
  const W = 1123, H = 794, CX = 561.5, GD = '#C9971C', DK = '#0A3B2C'
  const net = d.brand.replace(/^Vochus\s+/i, '')
  const g = ctx.createRadialGradient(CX, 357, 0, CX, 357, 711); g.addColorStop(0, '#FFFDF5'); g.addColorStop(0.7, '#FFF6DD'); g.addColorStop(1, '#F6E8C3')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = DK; ctx.lineWidth = 12; ctx.strokeRect(28, 28, W - 56, H - 56)
  ctx.strokeStyle = GD; ctx.lineWidth = 2; ctx.strokeRect(47, 47, W - 94, H - 94); ctx.lineWidth = 1; ctx.strokeRect(54.5, 54.5, W - 109, H - 109)
  ;[[51, 51], [W - 51, 51], [51, H - 51], [W - 51, H - 51]].forEach(([x, y]) => { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillStyle = GD; ctx.fillRect(-17, -17, 34, 34); ctx.restore() })
  ctx.fillStyle = DK; ctx.font = '600 16px ' + SANS; spaced(ctx, d.brand.toUpperCase(), CX, 92, 7, 'center')
  ctx.font = '900 68px ' + SERIF; spaced(ctx, 'CERTIFICATE', CX, 160, 6, 'center')
  ctx.fillStyle = '#8A6400'; ctx.font = '600 20px ' + SANS; spaced(ctx, 'OF ACHIEVEMENT', CX, 216, 14, 'center')
  ctx.fillStyle = GD; ctx.fillRect(398.5, 267, 90, 2); ctx.fillRect(CX + 163 - 90, 267, 90, 2)
  star(ctx, 398.5 + 90 + 14 + 13, 268, 26, GD); star(ctx, CX, 268, 38, GD); star(ctx, CX + 163 - 90 - 14 - 13, 268, 26, GD)
  ctx.fillStyle = '#2B4A3F'; ctx.font = '500 17px ' + SANS; spaced(ctx, 'THIS STAR ACHIEVER AWARD IS PROUDLY PRESENTED TO', CX, 318, 3, 'center')
  // Name: one line, or two for a long name (between the "presented to" line and the gold rule).
  const nameFit = fitName(d.name, (t, sz) => { ctx.font = 'italic 400 ' + sz + 'px ' + SERIF; return ctx.measureText(t).width }, { maxWidth: 780, max: 78, minOneLine: 54, maxTwoLine: 36, min: 26 })
  ctx.font = 'italic 400 ' + nameFit.size + 'px ' + SERIF; ctx.fillStyle = DK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const nameLh = nameFit.size * 1.05
  const nameY = nameFit.lines.length > 1 ? 374 : 385 // two lines sit a little higher, clear of the gold rule
  nameFit.lines.forEach((ln, i) => ctx.fillText(ln, CX, nameY + (i - (nameFit.lines.length - 1) / 2) * nameLh, 900))
  ctx.fillStyle = GD; ctx.fillRect(CX - 280, 430, 560, 2)
  const idLine = fitText(('AGENT ID: ' + d.agentCode + '  ·  ' + d.location).toUpperCase(), (t, sz) => { ctx.font = '600 ' + sz + 'px ' + SANS; return spacedWidth(ctx, t, 3) }, { maxWidth: 900, max: 18, min: 14 })
  ctx.fillStyle = '#8A6400'; ctx.font = '600 ' + idLine.size + 'px ' + SANS; spaced(ctx, idLine.text, CX, 457, 3, 'center')
  drawRich(ctx, certificateSentence(d.count, d.period, net), CX, 504, 820, 32.5, 21, '#14201B')
  // signature block (left)
  ctx.fillStyle = DK; ctx.fillRect(90, 662, 260, 2)
  ctx.font = '600 16px ' + SANS; spaced(ctx, d.signatory.toUpperCase(), 220, 683, 2, 'center')
  ctx.font = '500 13px ' + SANS; spaced(ctx, 'AUTHORIZED SIGNATURE', 220, 707, 1, 'center')
  if (sig) { ctx.save(); ctx.globalCompositeOperation = 'multiply'; const h = 88, w = Math.min(sig.width / sig.height * h, 260); ctx.drawImage(sig, 220 - w / 2, 582, w, h); ctx.restore() }
  // date block (right)
  ctx.fillStyle = DK; ctx.fillRect(773, 662, 260, 2)
  ctx.font = '600 17px ' + SANS; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(d.issued, 903, 644)
  ctx.font = '600 16px ' + SANS; spaced(ctx, 'DATE ISSUED', 903, 683, 2, 'center')
  // seal
  ;([[12, 22], [-12, 68]] as const).forEach(([rot, left]) => {
    ctx.save(); ctx.translate(501.5 + left + 15, 603 + 84 + 23); ctx.rotate(rot * Math.PI / 180)
    ctx.beginPath(); ctx.moveTo(-15, -23); ctx.lineTo(15, -23); ctx.lineTo(15, 23); ctx.lineTo(0, 12.9); ctx.lineTo(-15, 23); ctx.closePath(); ctx.fillStyle = DK; ctx.fill(); ctx.restore()
  })
  const sg = ctx.createRadialGradient(CX - 18, 627, 0, CX - 18, 627, 80); sg.addColorStop(0, '#F5D26B'); sg.addColorStop(1, GD)
  ctx.beginPath(); ctx.arc(CX, 663, 60, 0, 7); ctx.fillStyle = sg; ctx.fill()
  ctx.beginPath(); ctx.arc(CX, 663, 57.5, 0, 7); ctx.strokeStyle = DK; ctx.lineWidth = 5; ctx.stroke()
  ctx.beginPath(); ctx.arc(CX, 663, 45, 0, 7); ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([])
  star(ctx, CX, 663, 52, DK)
  return c.encode('jpeg', 95)
}
