import { useRef } from 'react'
import { channelGains } from '../audio/mixer'
import { clamp, clamp01 } from '../lib/math'
import { getPreset } from '../music/presets'
import { midiToFrequency, midiToName } from '../music/theory'
import { INSTRUMENT_SOURCES } from '../music/types'
import type { DrumSound, NoteEvent } from '../music/types'
import { useStation } from '../store/station'
import type { StationState } from '../store/station'
import { placeLabel } from './noteLabels'
import type { LabelSpot } from './noteLabels'
import { CANVAS_FONT, CANVAS_FONT_CONDENSED, COLORS, marketColor } from './palette'
import { useStationController } from './stationContext'
import { prefersReducedMotion, useCanvas } from './useFrameLoop'

const MIN_HZ = 30
const MAX_HZ = 16_000
const FLOOR_DB = -84
const TOP_DB = -34
/** Exaggerates the difference between loud and quiet bands. */
const CONTRAST = 1.5
/** Usual analyser slope: music loses energy towards the top, the display compensates. */
const TILT_DB_PER_OCTAVE = 3
const AXIS = 18
const FADE_MS = 260

const DRUM_NAMES: Record<DrumSound, string> = {
  kick: 'kick',
  clap: 'clap',
  percA: 'perc',
  percB: 'perc',
  hatClosed: 'hat',
  hatOpen: 'open hat',
}

interface Hit {
  hz: number
  label: string | null
  at: number
  holdMs: number
}

const position = (hz: number) => clamp01(Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ))

/**
 * The wordmark's own device used as an instrument: solid slabs cut by a signal.
 *
 * Playing: each slab is a frequency band. The upper half is the level now, the
 * lower half falls slowly and remembers the last seconds. A slab lights up in
 * the market colour when an asset plays a note at that pitch. The cut is the
 * waveform.
 *
 * Stopped: the slabs show the traded volume of the last minutes, unheard.
 */
export function SignalField({ axis = false, className }: { axis?: boolean; className?: string }) {
  const { engine } = useStationController()
  const levels = useRef<number[]>([])
  const memory = useRef<number[]>([])
  const wave = useRef<number[]>([])
  const hits = useRef<Hit[]>([])
  const lastStep = useRef('')
  const live = useRef(0)

  const ref = useCanvas((ctx, width, height) => {
    const state = useStation.getState()
    const now = performance.now()
    const playing = state.playback === 'playing'
    const plot = height - (axis ? AXIS : 0)
    const middle = plot * 0.6
    const count = Math.max(24, Math.floor(width / (width < 640 ? 11 : width < 1200 ? 17 : 21)))
    const slot = width / count
    const slab = Math.max(3, slot * 0.8)

    live.current += ((playing ? 1 : 0) - live.current) * 0.08
    if (live.current < 0.004) live.current = 0
    collectHits(state, lastStep, hits.current, now)
    hits.current = playing ? hits.current.filter((hit) => now - hit.at < hit.holdMs + FADE_MS) : []

    // Slabs
    const spectrum = live.current > 0 ? engine.readSpectrum() : null
    const resting = restingLevels(state, count)
    ctx.fillStyle = mix(COLORS.rest, COLORS.text, live.current)
    for (let i = 0; i < count; i++) {
      const heard = spectrum ? bandLevel(spectrum, engine.binHz, i / count, (i + 1) / count) : 0
      const target = heard * live.current + resting[i] * (1 - live.current)
      const previous = levels.current[i] ?? 0
      const level = previous + (target - previous) * (target > previous ? 0.55 : 0.2)
      levels.current[i] = level
      memory.current[i] = Math.max(level, (memory.current[i] ?? 0) - 0.007)
      const up = Math.max(5, level * middle * 0.94)
      const down = Math.max(5, memory.current[i] * (plot - middle) * 0.94)
      ctx.fillRect(i * slot, middle - up, slab, up + down)
    }

    // Notes, at the pitch they sound
    ctx.font = CANVAS_FONT_CONDENSED
    ctx.textAlign = 'left'
    const labels: LabelSpot[] = []
    for (const hit of hits.current) {
      const index = Math.min(count - 1, Math.floor(position(hit.hz) * count))
      const x = index * slot
      const top = middle - Math.max(5, (levels.current[index] ?? 0) * middle * 0.94)
      const bottom = middle + Math.max(5, (memory.current[index] ?? 0) * (plot - middle) * 0.94)
      ctx.globalAlpha = clamp01(1 - (now - hit.at - hit.holdMs) / FADE_MS)
      ctx.fillStyle = marketColor(state.mode)
      ctx.fillRect(x, top, slab, bottom - top)
      if (hit.label) {
        const labelWidth = ctx.measureText(hit.label).width
        const left = Math.min(x, width - labelWidth - 2)
        // Clear of every slab the text spans, not only of its own.
        const spanned = levels.current.slice(Math.floor(left / slot), Math.ceil((left + labelWidth) / slot))
        const spot = placeLabel(labels, left, middle - Math.max(5, Math.max(...spanned) * middle * 0.94) - 8)
        if (!spot) continue
        labels.push(spot)
        ctx.lineWidth = 5
        ctx.strokeStyle = COLORS.ink
        ctx.strokeText(hit.label, spot.x, spot.y)
        ctx.fillText(hit.label, spot.x, spot.y)
      }
    }
    ctx.globalAlpha = 1

    // The cut
    const still = prefersReducedMotion()
    const signal = playing && !still ? engine.readWaveform() : null
    const offset = still ? 0 : now * 0.05
    const points = 96
    ctx.beginPath()
    for (let i = 0; i <= points; i++) {
      const x = (i / points) * width
      const sample = signal ? signal[Math.floor((i / points) * (signal.length - 1))] : 0
      const eased = (wave.current[i] ?? 0) + (sample - (wave.current[i] ?? 0)) * 0.4
      wave.current[i] = eased
      const flow = Math.sin((x - offset) / 42) * 5
      const y = middle + clamp(flow - eased * plot * 0.4, -plot * 0.3, plot * 0.3)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.strokeStyle = COLORS.ink
    ctx.lineWidth = clamp(plot / 30, 5, 11)
    ctx.lineJoin = 'round'
    ctx.stroke()

    if (!axis) return
    ctx.font = CANVAS_FONT
    ctx.fillStyle = COLORS.dim
    for (const [hz, label] of [
      [50, '50'],
      [100, '100'],
      [500, '500'],
      [1_000, '1k'],
      [5_000, '5k'],
      [10_000, '10k Hz'],
    ] as const) {
      const left = Math.min(position(hz) * width, width - ctx.measureText(label).width)
      ctx.fillText(label, left, height - 3)
    }
  })

  return <canvas ref={ref} role="img" aria-label="Audio spectrum with the notes being played" className={className} />
}

/** Adds the notes of the current step once, skipping channels nobody hears. */
function collectHits(state: StationState, lastStep: { current: string }, hits: Hit[], at: number): void {
  const { pattern, step, params, presetId } = state
  if (!pattern || !params || step < 0) return
  const key = `${pattern.bar}.${step}`
  if (key === lastStep.current) return
  lastStep.current = key
  const gains = channelGains(state.mix)
  const drums = getPreset(presetId).sound.drums
  const stepMs = 15_000 / params.bpm
  for (const event of pattern.events) {
    if (event.step !== step || gains[event.instrument] === 0 || params.drives[event.instrument].presence < 0.1) continue
    const source = INSTRUMENT_SOURCES[event.instrument]
    const label = source === 'MARKET' ? null : `${source} ${noteName(event)}`
    // A repeated note replaces its fading predecessor.
    const repeated = label ? hits.findIndex((hit) => hit.label === label) : -1
    if (repeated >= 0) hits.splice(repeated, 1)
    hits.push({
      hz: event.drum ? drums[event.drum].frequency : midiToFrequency(event.midi),
      label,
      at,
      holdMs: event.drum ? 90 : Math.min(900, event.length * stepMs),
    })
  }
}

const noteName = (event: NoteEvent) => (event.drum ? DRUM_NAMES[event.drum] : midiToName(event.midi).replace('#', '♯'))

function bandLevel(data: Float32Array, binHz: number, from: number, to: number): number {
  if (binHz <= 0) return 0
  const span = MAX_HZ / MIN_HZ
  const low = MIN_HZ * Math.pow(span, from)
  const high = MIN_HZ * Math.pow(span, to)
  const first = Math.floor(low / binHz)
  const last = Math.max(first, Math.ceil(high / binHz) - 1)
  let db = -Infinity
  for (let bin = first; bin <= last && bin < data.length; bin++) db = Math.max(db, data[bin])
  if (!Number.isFinite(db)) return 0
  const tilted = db + TILT_DB_PER_OCTAVE * Math.log2(low / 1_000)
  return Math.pow(clamp01((tilted - FLOOR_DB) / (TOP_DB - FLOOR_DB)), CONTRAST)
}

/** Traded volume, newest on the right. Flat when no trades arrive. */
function restingLevels(state: StationState, count: number): number[] {
  const flat = new Array<number>(count).fill(0)
  if (state.snapshot?.global.stale ?? true) return flat
  const points = state.history.MARKET.slice(-count)
  const max = points.reduce((m, p) => Math.max(m, p.value), 0)
  if (max <= 0) return flat
  points.forEach((p, i) => (flat[count - points.length + i] = 0.06 + 0.5 * (p.value / max)))
  return flat
}

function mix(from: string, to: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const rgb = [0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t))
  return `rgb(${rgb.join(' ')})`
}
