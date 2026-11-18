// Smoke test: the Agent of the Month flyer and certificate render as JPEGs of the client's sizes, even with a very long
// name and a broken photo (falls back to initials).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadImage } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderFlyer, renderCertificate, type ArtData } from '../src/lib/award-art'

const data: ArtData = {
  name: 'Oluwaseyifunmi Adebayo-Ogunleye Babatunde', agentCode: 'AGT-00009', location: 'Oyo', count: 20, period: '2026-10',
  brand: 'Vochus Easy Save', signatory: 'Vochus Management', email: 'info@vochuseasysave.com', phone: '+234 803 394 8570',
  issued: '1 November 2026', photo: 'data:image/png;base64,broken', signature: null,
}

const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8

test('flyer is a 2160×2700 JPEG', async () => {
  const buf = await renderFlyer(data)
  assert.ok(isJpeg(buf))
  const img = await loadImage(buf)
  assert.equal(img.width, 2160)
  assert.equal(img.height, 2700)
})

test('certificate is a 2246×1588 JPEG', async () => {
  const buf = await renderCertificate(data)
  assert.ok(isJpeg(buf))
  const img = await loadImage(buf)
  assert.equal(img.width, 2246)
  assert.equal(img.height, 1588)
})

test('only data-URL pictures are loaded, never a path or web address', async () => {
  const { artImage } = await import('../src/lib/award-art')
  assert.equal(await artImage(join(process.cwd(), 'assets', 'award-signature.png')), null)
  assert.equal(await artImage('https://example.com/a.png'), null)
  assert.equal(await artImage('data:image/svg+xml;base64,PHN2Zy8+'), null)
  const png = readFileSync(join(process.cwd(), 'assets', 'award-signature.png')).toString('base64')
  assert.ok(await artImage(`data:image/png;base64,${png}`))
})

test('the picture and certificate say "started saving", matching the app and the email', async () => {
  const { flyerStatLines, certificateSentence } = await import('../src/lib/award-art')
  const lines = flyerStatLines('2026-10', 'Easy Save')
  assert.equal(lines[0], 'Customers started saving')
  assert.ok(!lines.join(' ').includes('registered'))
  const sentence = certificateSentence(20, '2026-10', 'Easy Save').map(s => s.t).join('')
  assert.match(sentence, /with 20 customers who started saving, the most of any agent/)
  assert.ok(!/registered|registration/.test(sentence))
})
