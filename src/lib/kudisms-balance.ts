// The KudiSMS account balance in naira, or null when it can't be read (not production, no token, gateway down, or an
// answer we don't recognise). Callers treat null as "unknown" and never block on it.
// https://my.kudisms.net/api/balance answers {"status":"error","error_code":"300"} without a token; the success shape
// isn't documented publicly, so any numeric `balance` field (number or "1,234.56") is accepted.
const API_URL = 'https://my.kudisms.net/api/balance'

export function parseBalance(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (d.status === 'error') return null
  const raw = d.balance ?? (d.data && typeof d.data === 'object' ? (d.data as Record<string, unknown>).balance : undefined)
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/[₦,\s]/g, '')) : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}

export async function kudiBalance(): Promise<number | null> {
  if (process.env.NODE_ENV !== 'production') return null
  const token = process.env.KUDISMS_API_TOKEN
  if (!token) return null
  try {
    const form = new FormData()
    form.append('token', token)
    const res = await fetch(API_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(8000) })
    return parseBalance(await res.json())
  } catch {
    return null
  }
}
