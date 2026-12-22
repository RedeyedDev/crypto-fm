import { useRef } from 'react'
import { clamp01 } from '../lib/math'
import { CANVAS_FONT, COLORS } from './palette'
import { useStation } from '../store/station'
import { useStationController } from './stationContext'
import { useCanvas } from './useFrameLoop'

const MIN_HZ = 30
const MAX_HZ = 16_000
const FLOOR_DB = -95
const TOP_DB = -22
const AXIS = 16

/** Audio display: what is leaving the mixer, before the master volume. */
export function Display() {
  return (
    <section aria-label="Audio display" className="relative grid border-b border-line bg-panel md:grid-cols-[2fr_1fr]">
      <Spectrum />
      <Oscilloscope />
      <Notice />
    </section>
  )
}

/** Explains silence instead of leaving the listener guessing. */
function Notice() {
  const error = useStation((s) => s.error)
  const mode = useStation((s) => s.mode)
  const playing = useStation((s) => s.playback === 'playing')
  const stale = useStation((s) => s.snapshot?.global.stale ?? true)
  const message =
    error ??
    (playing && stale && mode === 'live'
      ? 'No live trades yet. The instruments stay silent until data arrives. Simulation works without a connection.'
      : null)
  if (!message) return null
  return (
    <p role="status" className="absolute top-3 left-4 max-w-xl bg-ink/90 px-3 py-2 text-warn rack:left-6">
      {message}
    </p>
  )
}

function Spectrum() {
  const { engine } = useStationController()
  const peaks = useRef<number[]>([])
  const ref = useCanvas((ctx, width, height) => {
    const plot = height - AXIS
    const count = Math.max(24, Math.min(96, Math.floor(width / 10)))
    const slot = width / count
    const data = engine.readSpectrum()
    const xOf = (hz: number) => (Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * width

    ctx.font = CANVAS_FONT
    ctx.textAlign = 'center'
    for (const [hz, label] of [
      [100, '100'],
      [1_000, '1k'],
      [10_000, '10k Hz'],
    ] as const) {
      const x = Math.round(xOf(hz)) + 0.5
      ctx.fillStyle = COLORS.line
      ctx.fillRect(x, 0, 1, plot)
      ctx.fillStyle = COLORS.dim
      ctx.fillText(label, x, height - 4)
    }

    for (let i = 0; i < count; i++) {
      const from = MIN_HZ * Math.pow(MAX_HZ / MIN_HZ, i / count)
      const to = MIN_HZ * Math.pow(MAX_HZ / MIN_HZ, (i + 1) / count)
      let db = -Infinity
      if (data && engine.binHz > 0) {
        const first = Math.floor(from / engine.binHz)
        const last = Math.max(first, Math.ceil(to / engine.binHz) - 1)
        for (let bin = first; bin <= last && bin < data.length; bin++) db = Math.max(db, data[bin])
      }
      const level = Number.isFinite(db) ? clamp01((db - FLOOR_DB) / (TOP_DB - FLOOR_DB)) : 0
      const peak = Math.max(level, (peaks.current[i] ?? 0) - 0.008)
      peaks.current[i] = peak
      const barHeight = Math.max(1, level * plot)
      ctx.fillStyle = level > 0 ? COLORS.violet : COLORS.line
      ctx.fillRect(i * slot, plot - barHeight, slot - 2, barHeight)
      if (peak > 0.01) {
        ctx.fillStyle = COLORS.violetSoft
        ctx.fillRect(i * slot, plot - peak * plot - 2, slot - 2, 2)
      }
    }
  })
  return <canvas ref={ref} role="img" aria-label="Audio spectrum" className="h-36 w-full px-4 pt-3 rack:h-44 rack:px-6" />
}

function Oscilloscope() {
  const { engine } = useStationController()
  const ref = useCanvas((ctx, width, height) => {
    const middle = height / 2
    ctx.fillStyle = COLORS.line
    ctx.fillRect(0, Math.round(middle), width, 1)
    const data = engine.readWaveform()
    if (!data) return

    // Start on a rising zero crossing so the trace stands still.
    let start = 0
    for (let i = 1; i < data.length / 2; i++) {
      if (data[i - 1] <= 0 && data[i] > 0) {
        start = i
        break
      }
    }
    const span = Math.floor(data.length / 2)
    ctx.beginPath()
    for (let i = 0; i < span; i++) {
      const x = (i / (span - 1)) * width
      const y = middle - data[start + i] * middle * 0.95
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = COLORS.violetSoft
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    ctx.stroke()
  })
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label="Oscilloscope"
      className="h-24 w-full border-t border-line md:h-36 md:border-t-0 md:border-l rack:h-44"
    />
  )
}
