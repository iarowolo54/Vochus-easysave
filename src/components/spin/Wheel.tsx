'use client'

// The Spin & Win wheel, drawn on a canvas. The server picks the result; this only turns the wheel so the pointer
// (at the top) lands on that slice. Used by the public page and the super admin preview.
import { useEffect, useRef } from 'react'
import './spin.css'

export type WheelSlice = { id: string; label: string; color: string }

const SIZE = 720
const C = SIZE / 2
const R = C - 14
const TAU = Math.PI * 2

function ink(hex: string): string {
  const c = hex.replace('#', '')
  const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16)
  return (r * 299 + g * 587 + b * 114) / 1000 > 155 ? '#1c2333' : '#ffffff'
}

function draw(ctx: CanvasRenderingContext2D, slices: WheelSlice[], rotation: number) {
  ctx.clearRect(0, 0, SIZE, SIZE)
  if (!slices.length) return
  const arc = TAU / slices.length
  ctx.save()
  ctx.translate(C, C)
  ctx.rotate(rotation)
  slices.forEach((s, i) => {
    const a = -Math.PI / 2 + i * arc
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, a, a + arc); ctx.closePath()
    ctx.fillStyle = s.color; ctx.fill()
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.stroke()
    ctx.save()
    ctx.rotate(a + arc / 2)
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = ink(s.color)
    const size = s.label.length > 10 ? 26 : s.label.length > 7 ? 30 : 36
    ctx.font = `800 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`
    ctx.fillText(s.label, R - 30, 0)
    ctx.restore()
  })
  ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 12; ctx.stroke()
  ctx.restore()
}

/** Rotation (radians) at which slice `index` sits under the top pointer. */
function restingAngle(index: number, count: number): number {
  const arc = TAU / count
  return ((-(index * arc + arc / 2)) % TAU + TAU) % TAU
}

export default function Wheel({ slices, target, onDone, hub = 'VOCHUS', size }: {
  slices: WheelSlice[]
  /** Spin to this slice; change `nonce` to spin again to the same one. */
  target?: { sliceId: string; nonce: number } | null
  onDone?: () => void
  hub?: string
  size?: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const rotation = useRef(0)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) draw(ctx, slices, rotation.current)
  }, [slices])

  useEffect(() => {
    if (!target) return
    const ctx = canvas.current?.getContext('2d')
    const index = slices.findIndex(s => s.id === target.sliceId)
    if (!ctx || index < 0) { done.current?.(); return }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const start = rotation.current % TAU
    const end = restingAngle(index, slices.length)
    const turn = ((end - start) % TAU + TAU) % TAU + TAU * (reduce ? 1 : 6)
    const duration = reduce ? 600 : 4300
    const began = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / duration)
      rotation.current = start + turn * (1 - Math.pow(1 - t, 5))
      draw(ctx, slices, rotation.current)
      if (t < 1) frame = requestAnimationFrame(step)
      else { rotation.current %= TAU; done.current?.() }
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
    // Only a new target starts a spin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target])

  return (
    <div className="sw-wheel" style={size ? { width: size } : undefined}>
      <span className="sw-pointer" aria-hidden="true" />
      <canvas ref={canvas} width={SIZE} height={SIZE} role="img"
        aria-label={`Prize wheel with ${slices.length} slices: ${slices.map(s => s.label).join(', ')}`} />
      <span className="sw-hub" aria-hidden="true">{hub}</span>
    </div>
  )
}
