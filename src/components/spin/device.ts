'use client'

/**
 * What the Spin & Win page sends so the server can recognise this device again (src/lib/spin-device.ts):
 * a random id kept in the browser's storage, and a fingerprint (a hash of how this device draws and describes
 * itself), which stays the same in a private window. Only the server's hashes of these are stored.
 */
const STORE_KEY = 'vochus_sw_did'
let memoryId = ''
let cached: Promise<string> | null = null

function localId(): string {
  try {
    const have = localStorage.getItem(STORE_KEY)
    if (have && /^[A-Za-z0-9_-]{16,64}$/.test(have)) return have
  } catch { /* storage switched off: fall back to an id for this visit */ }
  if (!memoryId) {
    const b = new Uint8Array(18)
    crypto.getRandomValues(b)
    memoryId = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  try { localStorage.setItem(STORE_KEY, memoryId) } catch { /* ignore */ }
  return memoryId
}

function canvasSignal(): string {
  try {
    const c = document.createElement('canvas')
    c.width = 240; c.height = 60
    const g = c.getContext('2d')
    if (!g) return ''
    g.textBaseline = 'top'
    g.font = '16px Arial'
    g.fillStyle = '#f60'; g.fillRect(100, 5, 80, 30)
    g.fillStyle = '#069'; g.fillText('Vochus Spin ₦ 2,000 ✓', 4, 8)
    g.fillStyle = 'rgba(102, 204, 0, 0.7)'; g.font = '18px Georgia'; g.fillText('Easy Save 🎡', 6, 30)
    g.beginPath(); g.arc(200, 30, 20, 0, Math.PI * 2); g.stroke()
    return c.toDataURL()
  } catch { return '' }
}

function webglSignal(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl') as WebGLRenderingContext | null
    if (!gl) return ''
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return info ? `${gl.getParameter(info.UNMASKED_VENDOR_WEBGL)}|${gl.getParameter(info.UNMASKED_RENDERER_WEBGL)}` : String(gl.getParameter(gl.RENDERER))
  } catch { return '' }
}

async function fingerprint(): Promise<string> {
  try {
    if (!crypto?.subtle) return ''
    const n = navigator as Navigator & { deviceMemory?: number }
    const parts = [
      n.userAgent, n.platform, (n.languages ?? []).join(','), Intl.DateTimeFormat().resolvedOptions().timeZone,
      `${screen.width}x${screen.height}x${screen.colorDepth}`, String(window.devicePixelRatio),
      String(n.hardwareConcurrency ?? ''), String(n.deviceMemory ?? ''), String(n.maxTouchPoints ?? ''),
      canvasSignal(), webglSignal(),
    ]
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('||')))
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  } catch { return '' }
}

/** Value for the x-spin-device header: "<stored id>.<fingerprint>" (the fingerprint can be empty). */
export function spinDeviceHeader(): Promise<string> {
  if (!cached) cached = fingerprint().then(fp => `${localId()}.${fp}`)
  return cached
}
