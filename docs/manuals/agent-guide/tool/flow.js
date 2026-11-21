const { chromium } = require('playwright-core')
const fs = require('fs')
const OUT = process.argv[2], BASE = 'http://localhost:3004', FLOW = process.argv[3]
;(async () => {
  const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
  const st = OUT + '/tool/state.json'
  const ctx = await browser.newContext({ ...(fs.existsSync(st) ? { storageState: st } : {}), viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' })
  await ctx.addInitScript(() => { window.__vochusApp = 'agent'; try { localStorage.setItem('apk-banner-dismissed-agent','1') } catch {} })
  const page = await ctx.newPage()
  const snap = async (name, full) => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' }).catch(()=>{})
    await page.waitForTimeout(2500)
    await page.screenshot({ path: `${OUT}/shots/${name}.png`, fullPage: !!full })
    const t = await page.evaluate(() => document.body.innerText)
    fs.writeFileSync(`${OUT}/text/${name}.txt`, t)
    console.log('snap', name)
  }
  const go = async p => { await page.goto(BASE + p, { waitUntil: 'load', timeout: 400000 }); await page.waitForTimeout(2500) }
  const see = async (t) => page.getByText(t).first().waitFor({ timeout: 300000 })
  const login = async () => { if (fs.existsSync(st)) return; await go('/login'); await page.fill('input[type=text]', 'AGT-00287'); await page.fill('input[type=password]', 'UiTest-2026'); await page.click('button[type=submit]'); await page.waitForURL(/dashboard/, { timeout: 400000 }); await ctx.storageState({ path: st }) }
  const step = async (name, fn) => { try { await fn() } catch (e) { console.log('fail', name, e.message.split('\n')[0]); await page.screenshot({ path: `${OUT}/shots/_err-${name}.png` }).catch(()=>{}) } }
  const pick = async (q) => { await page.fill('input[aria-label="Search customers"]', q); const hit = page.locator('[aria-label="Matching customers"] button, [aria-label="Matching customers"] a').first(); await hit.waitFor({ timeout: 300000 }); await hit.click(); await page.waitForTimeout(3000) }
  await eval('(async () => {' + fs.readFileSync(FLOW, 'utf8') + '})()')
  await browser.close()
})()
