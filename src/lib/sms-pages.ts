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

export function smsPages(text: string): { chars: number; pages: number; unicode: boolean } {
  let gsmChars = 0
  let unicode = false
  for (const ch of text) {
    if (!isGsm(ch)) { unicode = true; break }
    gsmChars += EXTENDED.has(ch) ? 2 : 1
  }
  if (unicode) {
    const chars = text.length
    return { chars, pages: chars === 0 ? 0 : chars <= 70 ? 1 : Math.ceil(chars / 67), unicode }
  }
  return { chars: gsmChars, pages: gsmChars === 0 ? 0 : gsmChars <= 160 ? 1 : Math.ceil(gsmChars / 153), unicode }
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
