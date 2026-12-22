import { describe, expect, it } from 'vitest'
import { makeParams } from '../test/fixtures'
import type { ParamsOverride } from '../test/fixtures'
import { composeBar, createPhrase, euclid } from './composer'
import type { ComposeContext } from './composer'
import { PRESETS, getPreset } from './presets'
import type { PresetDefinition } from './presets'
import { SCALE_IDS, isInScale } from './theory'
import type { Tonality } from './theory'
import { DRUM_MIDI, INSTRUMENTS, LEVELS, MAPPINGS, STEPS_PER_BAR, TENSION_LEVELS } from './types'
import type { BarPattern, InstrumentId, NoteEvent } from './types'

function context(preset: PresetDefinition, params: ParamsOverride = {}, tonality?: Tonality, seed = 1): ComposeContext {
  return { preset, params: makeParams(params), tonality: tonality ?? preset.tonality, seed }
}

/** Renders `bars` bars exactly as the sequencer would. */
function render(ctx: ComposeContext, bars = 4, firstBar = 0): BarPattern[] {
  const out: BarPattern[] = []
  let phrase = createPhrase(ctx, Math.floor(firstBar / 4))
  for (let bar = firstBar; bar < firstBar + bars; bar++) {
    const index = Math.floor(bar / 4)
    if (phrase.index !== index) phrase = createPhrase(ctx, index)
    out.push(composeBar(ctx, phrase, bar))
  }
  return out
}

const notesOf = (patterns: BarPattern[], instrument: InstrumentId): NoteEvent[] =>
  patterns.flatMap((p) => p.events.filter((e) => e.instrument === instrument))

/** A spread of market states, from dead calm to everything at once. */
const MARKET_STATES: ParamsOverride[] = [
  { density: 0, tensionLevel: 0, allDrives: { energy: 0, level: 0, direction: -1, colorLevel: 0, bias: -1, color: 0 } },
  { density: 0.5, tensionLevel: 1, allDrives: { energy: 0.5, level: 2, direction: 0, colorLevel: 1 } },
  { density: 0.8, tensionLevel: 2, allDrives: { energy: 0.7, level: 3, direction: 1, colorLevel: 2, bias: 0.6 } },
  { density: 1, tensionLevel: 3, allDrives: { energy: 1, level: 4, direction: 1, colorLevel: 2, bias: 1, color: 1 } },
]

describe('preset definitions', () => {
  it('provides five distinct presets with the specified tempo ranges', () => {
    expect(PRESETS.map((p) => [p.name, ...p.bpmRange])).toEqual([
      ['Minimal Techno', 120, 128],
      ['Deep House', 115, 124],
      ['Ambient', 60, 85],
      ['Dark Techno', 125, 138],
      ['Cyberpunk', 90, 115],
    ])
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(5)
  })

  it.each(PRESETS)('$name has complete, well-formed pattern data', (preset) => {
    const grid16 = (g: readonly number[]) => expect(g).toHaveLength(STEPS_PER_BAR)
    grid16(preset.drums.kick)
    grid16(preset.drums.kickGhost)
    grid16(preset.drums.clap)
    grid16(preset.hats.open)
    grid16(preset.lead.stepWeights)
    expect(preset.hats.grids).toHaveLength(LEVELS)
    expect(preset.arp.gates).toHaveLength(LEVELS)
    expect(preset.bass.rhythms).toHaveLength(LEVELS)
    preset.hats.grids.forEach(grid16)
    preset.arp.gates.forEach(grid16)
    for (const rhythm of preset.bass.rhythms) {
      expect(rhythm.length).toBeGreaterThan(0)
      expect(rhythm.every((s) => s >= 0 && s < STEPS_PER_BAR)).toBe(true)
      expect([...rhythm].sort((a, b) => a - b)).toEqual(rhythm)
    }
    expect(preset.progressions).toHaveLength(TENSION_LEVELS)
    for (const progression of preset.progressions) expect(progression).toHaveLength(4)
    expect(Object.keys(preset.sensitivity).sort()).toEqual([...MAPPINGS].sort())
    expect(preset.swing).toBeGreaterThanOrEqual(0)
    expect(preset.swing).toBeLessThan(0.5)
    expect(preset.sound.fx.filterRange[0]).toBeLessThan(preset.sound.fx.filterRange[1])
  })

  it('gives every preset its own patterns, sounds, effects and sensitivity', () => {
    const unique = (pick: (p: PresetDefinition) => unknown) => new Set(PRESETS.map((p) => JSON.stringify(pick(p)))).size
    expect(unique((p) => p.drums)).toBe(5)
    expect(unique((p) => p.hats)).toBe(5)
    expect(unique((p) => p.bass)).toBe(5)
    expect(unique((p) => p.sound.bass)).toBe(5)
    expect(unique((p) => p.sound.drums)).toBe(5)
    expect(unique((p) => p.sound.fx)).toBe(5)
    expect(unique((p) => p.sensitivity)).toBe(5)
  })
})

describe('harmonic compatibility', () => {
  it('keeps every pitched note inside the selected scale, for all presets, scales and market states', () => {
    for (const preset of PRESETS) {
      for (const scale of SCALE_IDS) {
        for (const root of [0, 6, 11]) {
          const tonality: Tonality = { root, scale }
          MARKET_STATES.forEach((state, i) => {
            for (const pattern of render(context(preset, state, tonality, 10 + i), 4)) {
              for (const event of pattern.events) {
                if (event.drum) continue
                expect(isInScale(event.midi, tonality), `${preset.id} ${scale} ${event.instrument} ${event.midi}`).toBe(true)
              }
            }
          })
        }
      }
    }
  })

  it('emits well-formed events within safe ranges', () => {
    for (const preset of PRESETS) {
      for (const state of MARKET_STATES) {
        for (const pattern of render(context(preset, state), 16)) {
          for (const event of pattern.events) {
            expect(Number.isInteger(event.step)).toBe(true)
            expect(event.step).toBeGreaterThanOrEqual(0)
            expect(event.step).toBeLessThan(STEPS_PER_BAR)
            expect(event.velocity).toBeGreaterThan(0)
            expect(event.velocity).toBeLessThanOrEqual(1)
            expect(event.length).toBeGreaterThan(0)
            expect(event.midi).toBeGreaterThanOrEqual(24)
            expect(event.midi).toBeLessThanOrEqual(108)
            if (event.drum) expect(event.midi).toBe(DRUM_MIDI[event.drum])
          }
        }
      }
    }
  })

  it('keeps the bass in a low but audible register in every key', () => {
    for (let root = 0; root < 12; root++) {
      const ctx = context(getPreset('darkTechno'), MARKET_STATES[3], { root, scale: 'phrygian' })
      for (const note of notesOf(render(ctx, 4), 'bass')) {
        expect(note.midi).toBeGreaterThanOrEqual(28)
        expect(note.midi).toBeLessThanOrEqual(55)
      }
    }
  })

  it('follows the chord progression chosen by tension', () => {
    const preset = getPreset('cyberpunk')
    const relaxed = render(context(preset, { tensionLevel: 0 }), 4).map((p) => p.chordDegree)
    const tense = render(context(preset, { tensionLevel: 3 }), 4).map((p) => p.chordDegree)
    expect(relaxed).toEqual(preset.progressions[0])
    expect(tense).toEqual(preset.progressions[3])
  })
})

describe('determinism and structure', () => {
  it('composes exactly the same music for the same input', () => {
    for (const preset of PRESETS) {
      const a = render(context(preset, MARKET_STATES[2], undefined, 42), 16)
      const b = render(context(preset, MARKET_STATES[2], undefined, 42), 16)
      expect(a).toEqual(b)
    }
  })

  it('varies with the seed and from phrase to phrase', () => {
    const preset = getPreset('minimalTechno')
    const lead = (seed: number, firstBar: number) =>
      notesOf(render(context(preset, MARKET_STATES[2], undefined, seed), 4, firstBar), 'lead').map((n) => [n.step, n.midi])
    expect(lead(1, 0)).not.toEqual(lead(2, 0))
    expect(lead(1, 0)).not.toEqual(lead(1, 4))
  })

  it('repeats the bass motif inside a phrase when the harmony holds', () => {
    const preset = getPreset('minimalTechno')
    const [bar0, bar1] = render(context(preset, { tensionLevel: 0, allDrives: { level: 3 } }), 2)
    const shape = (p: BarPattern) => p.events.filter((e) => e.instrument === 'bass').map((e) => [e.step, e.midi])
    expect(shape(bar0).length).toBeGreaterThan(2)
    expect(shape(bar1)).toEqual(shape(bar0))
  })

  it('states the lead motif twice per phrase, the second time with a changed ending', () => {
    const preset = getPreset('cyberpunk')
    const bars = render(context(preset, { tensionLevel: 0, drives: { lead: { level: 4 } } }), 4)
    const steps = (p: BarPattern) => p.events.filter((e) => e.instrument === 'lead').map((e) => e.step)
    expect(steps(bars[2])).toEqual(steps(bars[0]))
    expect(steps(bars[3])).toEqual(steps(bars[1]))
    expect(notesOf(bars, 'lead').length).toBeGreaterThan(8)
  })

  it('marks phrase and section positions', () => {
    const bars = render(context(getPreset('deepHouse')), 6, 14)
    expect(bars.map((b) => [b.bar, b.phrase, b.barInPhrase])).toEqual([
      [14, 3, 2],
      [15, 3, 3],
      [16, 4, 0],
      [17, 4, 1],
      [18, 4, 2],
      [19, 4, 3],
    ])
  })

  it('adds a drum fill at the end of a phrase when the source is volatile', () => {
    const preset = getPreset('darkTechno')
    const perc = (colorLevel: 0 | 2) => {
      const bars = render(context(preset, { drives: { perc: { colorLevel, level: 3 } } }), 4)
      const late = (p: BarPattern) =>
        p.events.filter((e) => e.instrument === 'perc' && e.step >= 13 && (e.drum === 'clap' || e.drum === 'percA'))
      return { normal: late(bars[2]).length, last: late(bars[3]).length }
    }
    const calm = perc(0)
    const volatile = perc(2)
    expect(volatile.last).toBeGreaterThanOrEqual(3)
    expect(volatile.last).toBeGreaterThan(calm.last)
  })

  it('drops the kick before a new 16-bar section', () => {
    const preset = getPreset('minimalTechno')
    const ctx = context(preset, { drives: { perc: { level: 3 } } })
    const kicksInLastBeat = (bar: number) =>
      render(ctx, 1, bar)[0].events.filter((e) => e.drum === 'kick' && e.step >= 12).length
    expect(kicksInLastBeat(14)).toBeGreaterThan(0)
    expect(kicksInLastBeat(15)).toBe(0)
  })
})

describe('market influence on composition', () => {
  const count = (preset: PresetDefinition, params: ParamsOverride, instrument: InstrumentId) =>
    notesOf(render(context(preset, params), 4), instrument).length

  it('plays more notes as rhythmic density rises, never fewer', () => {
    for (const preset of PRESETS) {
      for (const instrument of ['perc', 'hats', 'bass', 'arp'] as const) {
        let previous = -1
        for (const density of [0, 0.25, 0.5, 0.75, 1]) {
          const n = count(preset, { density, allDrives: { level: 3, colorLevel: 1 } }, instrument)
          expect(n, `${preset.id} ${instrument} at density ${density}`).toBeGreaterThanOrEqual(previous)
          previous = n
        }
      }
    }
  })

  it('thins patterns by removing notes, not by reshuffling them', () => {
    const preset = getPreset('darkTechno')
    const at = (density: number) =>
      new Set(
        notesOf(render(context(preset, { density, allDrives: { level: 4 } }), 4), 'arp').map((e) => `${e.step}:${e.midi}`),
      )
    const sparse = at(0)
    const full = at(1)
    expect(sparse.size).toBeLessThan(full.size)
    for (const note of sparse) expect(full.has(note)).toBe(true)
  })

  it('makes each instrument busier at a higher level', () => {
    const preset = getPreset('minimalTechno')
    for (const instrument of ['hats', 'bass', 'lead', 'arp', 'perc'] as const) {
      const low = count(preset, { density: 1, drives: { [instrument]: { level: 0, energy: 0.1 } } }, instrument)
      const high = count(preset, { density: 1, drives: { [instrument]: { level: 4, energy: 0.9 } } }, instrument)
      expect(high, instrument).toBeGreaterThan(low)
    }
  })

  it('shapes the bass line with the direction of BTC momentum', () => {
    const preset = getPreset('minimalTechno')
    const line = (direction: -1 | 1) =>
      render(context(preset, { density: 1, drives: { bass: { level: 4, direction } } }), 1)[0]
        .events.filter((e) => e.instrument === 'bass')
        .map((e) => e.midi)
        .slice(1)
    const rising = line(1)
    const falling = line(-1)
    expect(rising).toEqual([...rising].sort((a, b) => a - b))
    expect(falling).toEqual([...falling].sort((a, b) => b - a))
    expect(new Set(rising).size).toBeGreaterThan(1)
  })

  it('widens the melody range with ETH volatility', () => {
    const preset = getPreset('cyberpunk')
    const span = (colorLevel: 0 | 2) => {
      let widest = 0
      for (let seed = 1; seed <= 12; seed++) {
        const ctx = context(preset, { drives: { lead: { level: 4, colorLevel } } }, undefined, seed)
        const pitches = notesOf(render(ctx, 4), 'lead').map((n) => n.midi)
        widest = Math.max(widest, Math.max(...pitches) - Math.min(...pitches))
      }
      return widest
    }
    expect(span(2)).toBeGreaterThan(span(0))
  })

  it('reverses the arpeggio with the direction of its source', () => {
    const preset = getPreset('cyberpunk')
    const arp = (direction: -1 | 1) =>
      render(context(preset, { density: 1, drives: { arp: { level: 4, direction } } }), 1)[0]
        .events.filter((e) => e.instrument === 'arp')
        .map((e) => e.midi)
    expect(arp(1)[1]).toBeGreaterThan(arp(1)[0])
    expect(arp(-1)[1]).toBeLessThan(arp(-1)[0])
  })

  it('brings in the backbeat and ghost kicks as percussion energy grows', () => {
    const preset = getPreset('minimalTechno')
    const drums = (level: number, energy: number, direction: 0 | 1 = 0) => {
      const events = notesOf(render(context(preset, { density: 0.8, drives: { perc: { level, energy, direction } } }), 4), 'perc')
      return {
        claps: events.filter((e) => e.drum === 'clap').length,
        kicks: events.filter((e) => e.drum === 'kick').length,
      }
    }
    const quiet = drums(0, 0.05)
    const loud = drums(4, 0.95)
    expect(quiet.claps).toBe(0)
    expect(loud.claps).toBeGreaterThan(0)
    expect(quiet.kicks).toBe(16) // four-on-the-floor only
    expect(loud.kicks).toBeGreaterThan(16)
    // Buying pressure alone unlocks extra kicks at the same activity level.
    expect(drums(2, 0.5, 1).kicks).toBeGreaterThanOrEqual(drums(2, 0.5, 0).kicks)
  })

  it('opens the hi-hats when DOGE volume is high', () => {
    const preset = getPreset('deepHouse')
    const open = (colorLevel: 0 | 2) =>
      notesOf(render(context(preset, { drives: { hats: { colorLevel } } }), 1), 'hats').filter((e) => e.drum === 'hatOpen').length
    expect(open(0)).toBe(0)
    expect(open(2)).toBe(4)
  })

  it('silences instruments whose data source is stale', () => {
    const preset = getPreset('minimalTechno')
    const bars = render(context(preset, { density: 1, drives: { bass: { presence: 0 }, hats: { presence: 0.01 } } }), 4)
    expect(notesOf(bars, 'bass')).toHaveLength(0)
    expect(notesOf(bars, 'hats')).toHaveLength(0)
    expect(notesOf(bars, 'perc').length).toBeGreaterThan(0)
    expect(notesOf(bars, 'arp').length).toBeGreaterThan(0)
  })

  it('writes for every instrument at a normal market state', () => {
    for (const preset of PRESETS) {
      const bars = render(context(preset, { density: 0.7, allDrives: { level: 3, energy: 0.7 } }), 8)
      for (const instrument of INSTRUMENTS) {
        expect(notesOf(bars, instrument).length, `${preset.id} ${instrument}`).toBeGreaterThan(0)
      }
    }
  })
})

describe('euclid', () => {
  it('spreads pulses evenly and rotates them', () => {
    expect(euclid(4, 16).map(Number)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
    expect(euclid(4, 16, 2).map(Number)).toEqual([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0])
    for (let pulses = 0; pulses <= 16; pulses++) {
      expect(euclid(pulses, 16, 5).filter(Boolean)).toHaveLength(pulses)
    }
    expect(euclid(99, 16).filter(Boolean)).toHaveLength(16)
  })
})
