import { useRef } from 'react'
import { formatMood } from '../lib/format'
import { EMOTION_BOUNDARIES } from '../music/mood/emotions'
import { MOOD_HISTORY_LENGTH, MOOD_SAMPLE_MS, useStation } from '../store/station'
import type { MoodPoint } from '../store/station'
import { CANVAS_FONT, COLORS, moodColor } from './palette'
import { useCanvas } from './useFrameLoop'

const WINDOW_MS = MOOD_HISTORY_LENGTH * MOOD_SAMPLE_MS
const GAP_MS = MOOD_SAMPLE_MS * 2.5
/** Room for the scale on the left, and for the name above each plot. */
const AXIS = 34
const TITLE = 14

/**
 * Mood and Energy of the last 15 minutes, one above the other on the same time axis.
 * They have different scales, so they never share a plot. Hover to read both.
 */
export function MoodHistory({ className }: { className?: string }) {
  const pointer = useRef<number | null>(null)
  const latest = useStation((s) => s.moodHistory[s.moodHistory.length - 1] ?? null)

  const ref = useCanvas((ctx, width, height) => {
    const { moodHistory: points } = useStation.getState()
    const end = points.length > 0 ? Math.max(points[points.length - 1].time, Date.now() - MOOD_SAMPLE_MS) : Date.now()
    const right = width - 4
    const x = (time: number) => right - ((end - time) / WINDOW_MS) * (right - AXIS)
    const moodBottom = Math.round(height * 0.64)
    const energyTop = moodBottom + TITLE + 6
    const moodY = (mood: number) => TITLE + 5 + ((100 - mood) / 200) * (moodBottom - TITLE - 10)
    const energyY = (energy: number) => height - 1 - (energy / 100) * (height - energyTop - 2)

    ctx.font = CANVAS_FONT
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = COLORS.line
    for (const mood of EMOTION_BOUNDARIES) ctx.fillRect(AXIS, Math.round(moodY(mood)), right - AXIS, 1)
    ctx.fillRect(AXIS, height - 1, right - AXIS, 1)
    ctx.fillStyle = COLORS.dim
    ctx.fillRect(AXIS, Math.round(moodY(0)), right - AXIS, 1)
    for (const mood of [60, 0, -60]) ctx.fillText(formatMood(mood), AXIS - 6, moodY(mood))
    ctx.fillText('100', AXIS - 6, energyY(100) + 3)
    ctx.fillText('0', AXIS - 6, height - 5)
    ctx.textBaseline = 'alphabetic'
    ctx.textAlign = 'left'
    ctx.fillText('Mood', AXIS, 10)
    ctx.fillText('Energy', AXIS, energyTop - 4)
    if (points.length === 0) return

    const breaks = (i: number) => i === 0 || points[i].time - points[i - 1].time > GAP_MS
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = 2
    points.forEach((p, i) => {
      if (breaks(i)) return
      const before = points[i - 1]
      // Every piece has the colour of its own mood. Pieces set by hand are dashed.
      ctx.strokeStyle = moodColor((before.mood + p.mood) / 2)
      ctx.setLineDash(p.manual ? [2, 5] : [])
      ctx.beginPath()
      ctx.moveTo(x(before.time), moodY(before.mood))
      ctx.lineTo(x(p.time), moodY(p.mood))
      ctx.stroke()
      ctx.setLineDash([])
      ctx.strokeStyle = COLORS.text
      ctx.beginPath()
      ctx.moveTo(x(before.time), energyY(before.energy))
      ctx.lineTo(x(p.time), energyY(p.energy))
      ctx.stroke()
    })
    const last = points[points.length - 1]
    dot(ctx, x(last.time), moodY(last.mood), moodColor(last.mood))
    dot(ctx, x(last.time), energyY(last.energy), COLORS.text)

    if (pointer.current === null) return
    const target = end - ((right - pointer.current) / (right - AXIS)) * WINDOW_MS
    const near = points.reduce((a, b) => (Math.abs(b.time - target) < Math.abs(a.time - target) ? b : a))
    const at = x(near.time)
    ctx.fillStyle = COLORS.dim
    ctx.fillRect(at, 0, 1, height)
    const label = readout(near)
    const textWidth = ctx.measureText(label).width
    const left = at + textWidth + 14 > width ? at - textWidth - 12 : at + 4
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
      aria-label={`Market mood and energy, last 15 minutes. ${latest ? `Now mood ${formatMood(latest.mood)}, energy ${Math.round(latest.energy)}` : 'No data yet'}`}
      className={className}
      onPointerMove={(event) => {
        pointer.current = event.clientX - event.currentTarget.getBoundingClientRect().left
      }}
      onPointerLeave={() => {
        pointer.current = null
      }}
    />
  )
}

function readout(point: MoodPoint): string {
  const seconds = Math.max(0, Math.round((Date.now() - point.time) / 1000))
  const ago = `−${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return `Mood ${formatMood(point.mood)}  Energy ${Math.round(point.energy)}  ${ago}${point.manual ? '  by hand' : ''}`
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.fillStyle = COLORS.ink
  ctx.beginPath()
  ctx.arc(x, y, 6, 0, 7)
  ctx.fill()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x, y, 4, 0, 7)
  ctx.fill()
}
