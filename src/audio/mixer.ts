import { clamp, clamp01, finiteOr } from '../lib/math'
import { INSTRUMENTS } from '../music/types'
import type { InstrumentId } from '../music/types'

/**
 * Mixer maths, kept free of Web Audio so it can be tested directly.
 * All output-level safety limits are defined here.
 */

export interface ChannelState {
  /** Fader position, 0..1. */
  volume: number
  mute: boolean
  solo: boolean
}

export type MixState = Record<InstrumentId, ChannelState>

/** No fader can boost: unity gain is the ceiling for channels and for the master. */
export const MAX_GAIN = 1
/** Level at which the master limiter starts to hold the signal down. */
export const LIMITER_THRESHOLD_DB = -3
/** Absolute output ceiling enforced by the soft clipper behind the limiter. */
export const OUTPUT_CEILING = 0.97
export const DEFAULT_MASTER_VOLUME = 0.75
export const DEFAULT_CHANNEL_VOLUME = 0.8

export function defaultMix(): MixState {
  return Object.fromEntries(
    INSTRUMENTS.map((id) => [id, { volume: DEFAULT_CHANNEL_VOLUME, mute: false, solo: false }]),
  ) as MixState
}

/** Fader position → linear gain with a squared taper; never above unity, never NaN. */
export function faderToGain(position: number): number {
  const p = clamp01(finiteOr(position, 0))
  return Math.min(MAX_GAIN, p * p)
}

/**
 * Gain of every channel after mute and solo.
 * Mute always wins. If any channel is soloed, only soloed channels are heard.
 */
export function channelGains(mix: MixState): Record<InstrumentId, number> {
  const anySolo = INSTRUMENTS.some((id) => mix[id].solo)
  return Object.fromEntries(
    INSTRUMENTS.map((id) => {
      const channel = mix[id]
      const audible = !channel.mute && (!anySolo || channel.solo)
      return [id, audible ? faderToGain(channel.volume) : 0]
    }),
  ) as Record<InstrumentId, number>
}

/**
 * Transfer curve of the final soft clipper: transparent up to 70% of full scale,
 * then it bends smoothly and never passes OUTPUT_CEILING. A limiter alone still
 * lets fast transients overshoot; this stage cannot.
 */
export function softClip(x: number): number {
  if (Number.isNaN(x)) return 0
  const knee = 0.7
  const magnitude = Math.abs(x)
  if (magnitude <= knee) return x
  const room = OUTPUT_CEILING - knee
  return Math.sign(x) * (knee + room * Math.tanh((magnitude - knee) / room))
}

interface PanSpec {
  /** Resting position. */
  base: number
  /** How far buying (right) or selling (left) shifts the channel. */
  shift: number
  /** Width of the slow back-and-forth movement. */
  sway: number
  /** Length of one full movement, in sixteenths. */
  period: number
}

/** Kick, percussion and bass stay centred so the low end keeps its weight. */
const PAN: Record<InstrumentId, PanSpec> = {
  perc: { base: 0, shift: 0, sway: 0, period: 64 },
  hats: { base: 0.12, shift: 0.3, sway: 0.25, period: 64 },
  bass: { base: 0, shift: 0, sway: 0, period: 64 },
  lead: { base: -0.12, shift: 0.4, sway: 0.3, period: 96 },
  arp: { base: 0.15, shift: 0.4, sway: 0.5, period: 32 },
  atmos: { base: 0, shift: 0.3, sway: 0.3, period: 128 },
}

/** Stereo position (-1 left .. 1 right) of a channel for a signed buy/sell imbalance. */
export function panPosition(id: InstrumentId, stereo: number, absStep: number): number {
  const spec = PAN[id]
  const s = clamp(finiteOr(stereo, 0), -1, 1)
  const movement = Math.sin((2 * Math.PI * absStep) / spec.period) * spec.sway * (0.25 + 0.75 * Math.abs(s))
  return clamp(spec.base + spec.shift * s + movement, -0.85, 0.85)
}
