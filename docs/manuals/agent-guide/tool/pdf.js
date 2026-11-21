const { chromium } = require('playwright-core')
const { execFileSync } = require('child_process')
;(async () => {
  const [src, out] = process.argv.slice(2)
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
  const p = await b.newPage()
  await p.goto('file://' + src, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready)
  await p.pdf({ path: out + '.body.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true })
  const n = parseInt(execFileSync('pdfinfo', [out + '.body.pdf']).toString().match(/Pages:\s+(\d+)/)[1], 10)
  let pages = ''
  for (let i = 1; i <= n; i++) pages += `<div class="pg">${i === 1 ? '' : `<div class="f"><span>Vochus Easy Save · Agent guide</span><span>${i}</span></div>`}</div>`
  const html = `<!doctype html><html><head><style>@font-face{font-family:'Source Sans 3';font-weight:400;src:url(file://${require('path').dirname(src)}/fonts/SourceSans3-Regular.ttf)}</style><style>@page{size:A4;margin:0}body{margin:0}.pg{height:297mm;position:relative;page-break-after:always}.f{position:absolute;left:20mm;right:20mm;bottom:11mm;display:flex;justify-content:space-between;font:8.5pt 'Source Sans 3',sans-serif;color:#666;border-top:0.5pt solid #d6d6d6;padding-top:2mm}</style></head><body>${pages}</body></html>`
  require('fs').writeFileSync(src + '.foot.html', html); await p.goto('file://' + src + '.foot.html', { waitUntil: 'networkidle' }); require('fs').unlinkSync(src + '.foot.html'); await p.evaluate(() => document.fonts.ready)
  await p.pdf({ path: out + '.foot.pdf', format: 'A4', printBackground: false, preferCSSPageSize: true })
  await b.close()
  execFileSync('/opt/homebrew/bin/python3', ['-c', `
import pypdf,sys
w=pypdf.PdfWriter(clone_from=sys.argv[1]); f=pypdf.PdfReader(sys.argv[2])
for i,pg in enumerate(w.pages):
    pg.merge_page(f.pages[i])
w.add_metadata({'/Title':'Vochus Easy Save — Agent guide','/Author':'Vochus Easy Save'})
w.write(sys.argv[3])`, out + '.body.pdf', out + '.foot.pdf', out])
  require('fs').unlinkSync(out + '.body.pdf'); require('fs').unlinkSync(out + '.foot.pdf')
})()
