// How many SMS pages a text costs. KudiSMS bills per page.
// Plain (GSM-7) text: 160 characters on one page, 153 per page once split; the extension characters count twice.
// Any other character (₦, emoji, curly quotes) switches the whole text to Unicode: 70 on one page, 67 per page once
// split, counted in UTF-16 units, so an emoji counts twice.
const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXTENDED = '^{}\\[~]|€\f'
const BASIC = new Set(GSM_BASIC)
const EXTENDED = new Set(GSM_EXTENDED)

const isGsm = (ch: string) => BASIC.has(ch) || EXTENDED.has(ch)

/**
 * Pages for a list of character sizes: one page if it all fits, otherwise pack pages of `per` without splitting a
 * character (a GSM extension character is 2 septets, an emoji is 2 UTF-16 units; neither can straddle a page).
 */
function pack(sizes: number[], single: number, per: number): number {
  const total = sizes.reduce((s, n) => s + n, 0)
  if (total === 0) return 0
  if (total <= single) return 1
  let pages = 1
  let used = 0
  for (const n of sizes) {
    if (used + n > per) { pages++; used = 0 }
    used += n
  }
  return pages
}

export function smsPages(text: string): { chars: number; pages: number; unicode: boolean } {
  const chars = [...text]
  if (chars.every(isGsm)) {
    const sizes = chars.map(ch => (EXTENDED.has(ch) ? 2 : 1))
    return { chars: sizes.reduce((s, n) => s + n, 0), pages: pack(sizes, 160, 153), unicode: false }
  }
  const sizes = chars.map(ch => ch.length) // UTF-16 units: 2 for an emoji
  return { chars: text.length, pages: pack(sizes, 70, 67), unicode: true }
}

/** The characters that force Unicode, each once, in the order they first appear. */
export function unicodeCulprits(text: string): string[] {
  const out: string[] = []
  for (const ch of text) if (!isGsm(ch) && !out.includes(ch)) out.push(ch)
  return out
}

const SWAPS: Record<string, string> = {
  '₦': 'N', '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...',
  ' ': ' ', '•': '-', '×': 'x',
}

/** The one-tap fix: swap the usual culprits for plain look-alikes and drop anything else (emoji). */
export function makeGsmSafe(text: string): string {
  let out = ''
  for (const ch of text) {
    if (isGsm(ch)) out += ch
    else if (SWAPS[ch] !== undefined) out += SWAPS[ch]
  }
  // A dropped emoji leaves its spaces behind: tidy doubled spaces and the ends of each line.
  return out.replace(/ {2,}/g, ' ').replace(/^ +| +$/gm, '')
}
