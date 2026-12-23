import { clamp, clamp01, expLerp, lerp } from '../../lib/math'
import type { PresetDefinition } from '../presets/types'
import type { MoodParams } from '../types'

/** Continuous sound settings that follow the mood. The audio engine glides between them. */
export interface MoodTone {
  /** Treble of the tonal instruments, in dB: dull in dark states, open in bright ones. */
  trebleDb: number
  /** Resonance of the market filter: a dark, energetic market sounds sharper. */
  resonance: number
  /** Depth of the slow filter sweep, 0..1. */
  sweep: number
  /** Factor for the reverb sends: calm is far away, energetic is close. */
  space: number
  /** Where the reverb loses its treble, in Hz. */
  dampingHz: number
}

/** The sound without the Mood Engine. `sweep` then follows the volatility. */
export const plainTone = (volatility: number): MoodTone => ({
  trebleDb: 0,
  resonance: 0.9,
  sweep: 0.15 + 0.7 * volatility,
  space: 1,
  dampingHz: 20_000,
})

export function moodTone(preset: PresetDefinition, mood: MoodParams): MoodTone {
  const feeling = clamp(mood.mood, -1, 1) * preset.mood.expression
  const energy = clamp01(mood.energy)
  return {
    trebleDb: feeling < 0 ? 9 * feeling : 4 * feeling,
    resonance: 0.9 + 2.2 * Math.max(0, -feeling) * energy,
    sweep: lerp(0.1, 0.85, energy),
    space: clamp(1.3 - 0.6 * energy + 0.2 * feeling, 0.6, 1.5),
    dampingHz: expLerp(1_800, 12_000, (feeling + 1) / 2),
  }
}
