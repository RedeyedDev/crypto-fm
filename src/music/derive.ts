import { expLerp, lerp } from '../lib/math'
import { progressionForMood, tonalityFor } from './mood/harmony'
import { EXPRESSION } from './mood/profiles'
import { VIBES } from './mood/vibes'
import type { PresetDefinition } from './presets/types'
import type { Tonality } from './theory'
import { LEVELS } from './types'
import type { InstrumentId, MoodParams, MusicParams } from './types'

/**
 * Small derivations shared by the composer (which acts on them) and the mapper
 * (which reports them in the event log), so the log always states exactly what
 * the music does. `mood` is null while the Mood Engine is off.
 */

export function progressionFor(preset: PresetDefinition, tensionLevel: number): readonly number[] {
  return preset.progressions[Math.min(Math.max(0, tensionLevel), preset.progressions.length - 1)]
}

/** The chords the music is heading for: chosen by the mood, or by tension while the Mood Engine is off. */
export function currentProgression(preset: PresetDefinition, params: MusicParams): readonly number[] {
  const { mood, tensionLevel } = params
  return mood ? progressionForMood(preset.mood, mood.emotion, mood.development, mood.vibe) : progressionFor(preset, tensionLevel)
}

/** The key and mode the music is heading for. */
export function currentTonality(preset: PresetDefinition, tonality: Tonality, params: MusicParams | null): Tonality {
  const mood = params?.mood
  return mood ? tonalityFor(preset.mood, tonality, mood.emotion, mood.followMode) : tonality
}

/** The pattern an instrument really plays: a vibe can make it busier or calmer than its market data asks for. */
export function playedLevel(id: InstrumentId, level: number, mood: MoodParams | null): number {
  const shift = mood ? (VIBES[mood.vibe].levels[id] ?? 0) : 0
  return Math.max(0, Math.min(LEVELS - 1, level + shift))
}

export function leadNoteCount(preset: PresetDefinition, level: number, mood: MoodParams | null): number {
  const count = Math.round(lerp(preset.lead.notes[0], preset.lead.notes[1], level / (LEVELS - 1)))
  return mood ? Math.min(VIBES[mood.vibe].melody.maxNotes, count) : count
}

/** A factor of the mood's expression, as far as the genre goes along with it. */
export const expressed = (preset: PresetDefinition, factor: number): number => 1 + (factor - 1) * preset.mood.expression

/** Melodic span of the lead in scale steps. */
export function leadSpan(preset: PresetDefinition, colorLevel: number, mood: MoodParams | null): number {
  const span = Math.round(lerp(preset.lead.range[0], preset.lead.range[1], colorLevel / 2))
  return mood ? Math.max(2, Math.round(span * expressed(preset, EXPRESSION[mood.emotion].span) * VIBES[mood.vibe].melody.span)) : span
}

/** The most energetic markets add an octave. */
export function arpOctaves(preset: PresetDefinition, colorLevel: number, mood: MoodParams | null): number {
  const octaves = Math.round(lerp(preset.arp.octaves[0], preset.arp.octaves[1], colorLevel / 2))
  return mood?.energyLevel === LEVELS - 1 ? Math.min(3, octaves + 1) : octaves
}

const FILL_EVERY = [4, 4, 2, 1, 1]

/** Phrases from one drum fill to the next, or null for none. Energy decides, and a volatile source adds to it. */
export function fillInterval(preset: PresetDefinition, colorLevel: number, mood: MoodParams | null): number | null {
  if (preset.drums.fill === 'none') return null
  if (!mood) return colorLevel >= 1 ? 1 : null
  return FILL_EVERY[Math.max(0, Math.min(LEVELS - 1, mood.energyLevel + colorLevel - 1))]
}

export const describeFills = (interval: number): string => (interval === 1 ? 'fills every phrase' : `fills every ${interval} phrases`)

/** Dark states keep the hi-hats closed. */
export function openHatsEnabled(colorLevel: number, mood: MoodParams | null): boolean {
  return colorLevel >= 1 && (!mood || EXPRESSION[mood.emotion].openHats)
}

/** Cutoff of the market filter in Hz for a 0..1 openness. */
export function filterCutoff(preset: PresetDefinition, openness: number): number {
  const [low, high] = preset.sound.fx.filterRange
  return expLerp(low, high, openness)
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']

/** Chord roots as scale-step numerals, e.g. "I · I · VI · VII" (chord quality follows the scale). */
export function describeProgression(degrees: readonly number[]): string {
  return degrees.map((d) => ROMAN[((d % 7) + 7) % 7]).join(' · ')
}

/** One-line summary of what an instrument is currently told to play. */
export function describeInstrumentState(id: InstrumentId, preset: PresetDefinition, params: MusicParams): string {
  const drive = params.drives[id]
  const hits = (grid: readonly number[]) => grid.filter((v) => v > 0).length
  const { mood } = params
  const fills = fillInterval(preset, drive.colorLevel, mood)
  switch (id) {
    case 'bass':
      return `Up to ${preset.bass.rhythms[playedLevel(id, drive.level, mood)].length} notes per bar, ${{ '-1': 'falling', '0': 'level', '1': 'rising' }[drive.direction]}`
    case 'lead':
      return `${leadNoteCount(preset, drive.level, mood)} notes, range ${leadSpan(preset, drive.colorLevel, mood)} steps`
    case 'arp':
      return `Up to ${hits(preset.arp.gates[playedLevel(id, drive.level, mood)])} notes per bar, ${{ '-1': 'down', '0': 'up-down', '1': 'up' }[drive.direction]}, ${arpOctaves(preset, drive.colorLevel, mood)} oct`
    case 'perc':
      return `Intensity ${drive.level + 1} of ${LEVELS}${drive.level >= preset.drums.clapFromLevel ? ', backbeat' : ''}${fills === null ? '' : mood ? `, ${describeFills(fills)}` : ', fills'}`
    case 'hats':
      return `Pattern ${drive.level + 1} of ${LEVELS}${openHatsEnabled(drive.colorLevel, mood) ? ', open hats' : ''}`
    case 'atmos':
      return `Chords ${describeProgression(currentProgression(preset, params))}`
  }
}
