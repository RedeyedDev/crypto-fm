import { useRef } from 'react'
import { formatPrice, formatUsd } from '../lib/format'
import { useStation } from '../store/station'
import type { SeriesId } from '../store/station'
import { CANVAS_FONT, COLORS, marketColor } from './palette'
import { useCanvas } from './useFrameLoop'

const WINDOW_MS = 110_000
/** Samples arrive every 500 ms; drawing slightly in the past lets the line scroll smoothly. */
const DELAY_MS = 600
/** A longer pause between samples is shown as a gap, never bridged. */
const GAP_MS = 3_000

/** Scrolling line of the last two minutes. Hover to read a value. */
export function SeriesChart({ id }: { id: SeriesId }) {
  const pointer = useRef<number | null>(null)
  const format = id === 'MARKET' ? (v: number) => `${formatUsd(v)}/s` : formatPrice

  const ref = useCanvas((ctx, width, height) => {
    const { history, mode } = useStation.getState()
    const points = history[id]
    const tone = marketColor(mode)
    if (points.length < 2) return
    const right = width - 6
    const end = Date.now() - DELAY_MS
    const xOf = (time: number) => right - ((end - time) / WINDOW_MS) * right

    let min = Infinity
    let max = -Infinity
    for (const p of points) {
      min = Math.min(min, p.value)
      max = Math.max(max, p.value)
    }
    // Keep at least 4 bps of range so a quiet market looks quiet.
    const middle = (min + max) / 2
    const half = Math.max((max - min) / 2, middle * 2e-4) * 1.15
    const yOf = (value: number) => 5 + (1 - (value - middle + half) / (2 * half)) * (height - 10)

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, right, height)
    ctx.clip()
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    ctx.strokeStyle = tone
    ctx.beginPath()
    points.forEach((p, i) => {
      const x = xOf(p.time)
      if (i === 0 || p.time - points[i - 1].time > GAP_MS) ctx.moveTo(x, yOf(p.value))
      else ctx.lineTo(x, yOf(p.value))
    })
    ctx.stroke()
    ctx.restore()

    // End marker: interpolated between the two samples around the right edge.
    const last = points[points.length - 1]
    const before = points[points.length - 2]
    if (end - last.time < GAP_MS) {
      const t = Math.min(1, Math.max(0, (end - before.time) / (last.time - before.time || 1)))
      const x = Math.min(right, xOf(last.time))
      ctx.fillStyle = COLORS.ink
      ctx.beginPath()
      ctx.arc(x, yOf(before.value + (last.value - before.value) * t), 6, 0, 7)
      ctx.fill()
      ctx.fillStyle = tone
      ctx.beginPath()
      ctx.arc(x, yOf(before.value + (last.value - before.value) * t), 4, 0, 7)
      ctx.fill()
    }

    if (pointer.current === null) return
    const target = end - ((right - pointer.current) / right) * WINDOW_MS
    const nearest = points.reduce((a, b) => (Math.abs(b.time - target) < Math.abs(a.time - target) ? b : a))
    const x = xOf(nearest.time)
    ctx.fillStyle = COLORS.dim
    ctx.fillRect(x, 0, 1, height)
    const label = `${format(nearest.value)}  −${Math.max(0, Math.round((Date.now() - nearest.time) / 1000))}s`
    ctx.font = CANVAS_FONT
    const textWidth = ctx.measureText(label).width
    const left = x + textWidth + 14 > width ? x - textWidth - 12 : x + 4
    ctx.fillStyle = COLORS.panel
    ctx.fillRect(left, 0, textWidth + 8, 16)
    ctx.fillStyle = COLORS.text
    ctx.textAlign = 'left'
    ctx.fillText(label, left + 4, 11)
  })

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={id === 'MARKET' ? 'Total traded volume, last two minutes' : `${id} price, last two minutes`}
      className="h-12 w-full"
      onPointerMove={(event) => {
        pointer.current = event.clientX - event.currentTarget.getBoundingClientRect().left
      }}
      onPointerLeave={() => {
        pointer.current = null
      }}
    />
  )
}
