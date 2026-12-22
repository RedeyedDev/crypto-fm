import { expLerp, lerp } from '../lib/math'
import type { PresetDefinition } from './presets/types'
import { LEVELS } from './types'
import type { InstrumentId, MusicParams } from './types'

/**
 * Small derivations shared by the composer (which acts on them) and the mapper
 * (which reports them in the event log), so the log always states exactly what
 * the music does.
 */

export function progressionFor(preset: PresetDefinition, tensionLevel: number): readonly number[] {
  return preset.progressions[Math.min(Math.max(0, tensionLevel), preset.progressions.length - 1)]
}

export function leadNoteCount(preset: PresetDefinition, level: number): number {
  return Math.round(lerp(preset.lead.notes[0], preset.lead.notes[1], level / (LEVELS - 1)))
}

/** Melodic span of the lead in scale steps. */
export function leadSpan(preset: PresetDefinition, colorLevel: number): number {
  return Math.round(lerp(preset.lead.range[0], preset.lead.range[1], colorLevel / 2))
}

export function arpOctaves(preset: PresetDefinition, colorLevel: number): number {
  return Math.round(lerp(preset.arp.octaves[0], preset.arp.octaves[1], colorLevel / 2))
}

export function percFillsEnabled(preset: PresetDefinition, colorLevel: number): boolean {
  return preset.drums.fill !== 'none' && colorLevel >= 1
}

export function openHatsEnabled(colorLevel: number): boolean {
  return colorLevel >= 1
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
  const octaves = arpOctaves(preset, drive.colorLevel)
  switch (id) {
    case 'bass':
      return `Up to ${preset.bass.rhythms[drive.level].length} notes per bar, ${{ '-1': 'falling', '0': 'level', '1': 'rising' }[drive.direction]}`
    case 'lead':
      return `${leadNoteCount(preset, drive.level)} notes, range ${leadSpan(preset, drive.colorLevel)} steps`
    case 'arp':
      return `Up to ${hits(preset.arp.gates[drive.level])} notes per bar, ${{ '-1': 'down', '0': 'up-down', '1': 'up' }[drive.direction]}, ${octaves} oct`
    case 'perc':
      return `Intensity ${drive.level + 1} of ${LEVELS}${drive.level >= preset.drums.clapFromLevel ? ', backbeat' : ''}${percFillsEnabled(preset, drive.colorLevel) ? ', fills' : ''}`
    case 'hats':
      return `Pattern ${drive.level + 1} of ${LEVELS}${openHatsEnabled(drive.colorLevel) ? ', open hats' : ''}`
    case 'atmos':
      return `Chords ${describeProgression(progressionFor(preset, params.tensionLevel))}`
  }
}
