// Smoke test: the Agent of the Month flyer and certificate render as JPEGs of the client's sizes, even with a very long
// name and a broken photo (falls back to initials).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadImage } from '@napi-rs/canvas'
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
