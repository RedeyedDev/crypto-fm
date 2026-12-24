import { describe, expect, it } from 'vitest'
import { Sequencer } from '../audio/sequencer'
import { hashSeed } from '../lib/rng'
import { makeMood, makeParams } from '../test/fixtures'
import type { ParamsOverride } from '../test/fixtures'
import { composeBar, createPhrase, euclid } from './composer'
import type { ComposeContext } from './composer'
import { describeInstrumentState } from './derive'
import { EMOTIONS } from './mood/emotions'
import type { EmotionId } from './mood/emotions'
import type { PhraseHarmony } from './mood/harmony'
import { VIBE_IDS } from './mood/vibes'
import type { VibeId } from './mood/vibes'
import { PRESETS, getPreset } from './presets'
import type { PresetDefinition } from './presets'
import { clampBpm } from './safety'
import { SCALE_IDS, degreeToMidi, isInScale } from './theory'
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
  it('provides distinct presets with the specified tempo ranges', () => {
    expect(PRESETS.map((p) => [p.name, ...p.bpmRange])).toEqual([
      ['Minimal Techno', 120, 128],
      ['Deep House', 115, 124],
      ['Ambient', 60, 85],
      ['Dark Techno', 125, 138],
      ['Cyberpunk', 90, 115],
      ['Dancefloor DnB', 172, 176],
      ['Neurofunk', 172, 178],
      ['Liquid DnB', 170, 175],
    ])
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length)
    // The absolute limits must not cut off a genre.
    for (const { bpmRange } of PRESETS) expect(bpmRange.map((bpm) => clampBpm(bpm, bpmRange))).toEqual(bpmRange)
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
    const all = PRESETS.length
    expect(unique((p) => p.drums)).toBe(all)
    expect(unique((p) => p.hats)).toBe(all)
    expect(unique((p) => p.bass)).toBe(all)
    expect(unique((p) => p.sound.bass)).toBe(all)
    expect(unique((p) => p.sound.drums)).toBe(all)
    expect(unique((p) => p.sound.fx)).toBe(all)
    expect(unique((p) => p.sensitivity)).toBe(all)
  })

  it('has a sound for every drum it plays', () => {
    for (const preset of PRESETS) {
      const played = new Set(MARKET_STATES.flatMap((state) => render(context(preset, state), 16)).flatMap((p) => p.events.flatMap((e) => e.drum ?? [])))
      expect([...played].filter((drum) => !preset.sound.drums[drum]), preset.id).toEqual([])
      expect(played.has(preset.drums.backbeat ?? 'clap')).toBe(true)
    }
  })

  it('uses a sub and a wobble only where the audio engine can play them', () => {
    for (const { id, sound } of PRESETS) {
      for (const voice of [sound.bass, sound.lead, sound.arp, sound.atmos]) {
        if (voice.sub !== undefined || voice.wobble) expect(voice.polyphony, id).toBe(1)
        if (!voice.wobble) continue
        expect(voice.fm, id).toBeUndefined()
        expect(voice.wobble.cycles.reduce((a, b) => a + b, 0), id).toBe(STEPS_PER_BAR)
      }
    }
  })
})

describe('harmonic compatibility', () => {
  // These tests collect what is wrong and assert once: an assertion per note would take seconds.
  it('keeps every pitched note inside the selected scale, for all presets, scales and market states', () => {
    const wrong: string[] = []
    let notes = 0
    for (const preset of PRESETS) {
      for (const scale of SCALE_IDS) {
        for (const root of [0, 6, 11]) {
          const tonality: Tonality = { root, scale }
          MARKET_STATES.forEach((state, i) => {
            for (const pattern of render(context(preset, state, tonality, 10 + i), 4)) {
              for (const event of pattern.events) {
                if (event.drum) continue
                notes++
                if (!isInScale(event.midi, tonality)) wrong.push(`${preset.id} ${scale} ${event.instrument} ${event.midi}`)
              }
            }
          })
        }
      }
    }
    expect(wrong).toEqual([])
    expect(notes).toBeGreaterThan(10_000)
  })

  it('emits well-formed events within safe ranges', () => {
    const wrong: string[] = []
    let notes = 0
    for (const preset of PRESETS) {
      for (const state of MARKET_STATES) {
        for (const pattern of render(context(preset, state), 16)) {
          for (const event of pattern.events) {
            const { step, velocity, length, midi, drum } = event
            notes++
            const inTime = Number.isInteger(step) && step >= 0 && step < STEPS_PER_BAR && length > 0
            const inRange = velocity > 0 && velocity <= 1 && midi >= 24 && midi <= 108
            if (!inTime || !inRange || (drum && midi !== DRUM_MIDI[drum])) wrong.push(`${preset.id} ${JSON.stringify(event)}`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
    expect(notes).toBeGreaterThan(10_000)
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

/** Plays a series of emotions, one phrase each, the way the sequencer would. */
function journey(preset: PresetDefinition, emotions: EmotionId[], params: ParamsOverride = {}, seed = 1): BarPattern[] {
  let previous: PhraseHarmony | null = null
  return emotions.flatMap((emotion, index) => {
    const mood = makeMood({ emotion, mood: EMOTIONS.indexOf(emotion) / 2 - 1, ...params.mood })
    const ctx = context(preset, { ...params, mood }, undefined, seed)
    const phrase = createPhrase(ctx, index, previous)
    previous = phrase.harmony
    return [0, 1, 2, 3].map((bar) => composeBar(ctx, phrase, index * 4 + bar))
  })
}

const EVERYTHING: EmotionId[] = ['neutral', 'melancholy', 'despair', 'despair', 'melancholy', 'neutral', 'optimism', 'euphoria', 'despair', 'neutral', 'euphoria']
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length

describe('music under the Mood Engine', () => {
  it('leaves every preset exactly as it was while the engine is off', () => {
    // Fingerprints of 64 bars per preset. Those of the first five were taken before the Mood Engine existed.
    const original = {
      minimalTechno: 1151179440,
      deepHouse: 2682646210,
      ambient: 3743711135,
      darkTechno: 1125837204,
      cyberpunk: 3820070788,
      dancefloorDnb: 3171300890,
      neurofunk: 2866552874,
      liquidDnb: 2881793938,
    }
    const now = PRESETS.map((preset) => {
      const sequencer = new Sequencer({ preset, tonality: preset.tonality, seed: 7, params: makeParams() })
      const numbers: number[] = []
      for (let bar = 0; bar < 64; bar++) {
        const level = bar % 5
        const colorLevel = (bar % 3) as 0 | 1 | 2
        const direction = (colorLevel - 1) as -1 | 0 | 1
        const allDrives = { level, energy: level / 4, colorLevel, direction }
        sequencer.setParams(makeParams({ density: (bar % 7) / 6, tensionLevel: bar % 4, allDrives }))
        for (let step = 0; step < STEPS_PER_BAR; step++) {
          for (const e of sequencer.advance().events) {
            numbers.push(e.step, e.midi, Math.round(e.velocity * 1e6), Math.round(e.length * 1e4), e.ratchet ?? 0)
          }
        }
      }
      return [preset.id, hashSeed(...numbers)]
    })
    expect(Object.fromEntries(now)).toEqual(original)
  })

  it('keeps every sounding note inside the mode of its bar, also across changes', () => {
    const wrong: string[] = []
    let notes = 0
    for (const preset of PRESETS) {
      for (const state of MARKET_STATES) {
        for (const surge of [0, 1] as const) {
          const bars = journey(preset, EVERYTHING, { ...state, mood: { surge, energyLevel: 4 } as never }, 3)
          bars.forEach((pattern, i) => {
            for (const event of pattern.events) {
              if (event.drum) continue
              const { instrument, midi, velocity, step, length } = event
              notes++
              if (velocity <= 0 || velocity > 1 || midi < 24 || midi > 100) wrong.push(`${preset.id} ${JSON.stringify(event)}`)
              const lastBar = Math.floor((step + length - 0.001) / STEPS_PER_BAR)
              for (let b = 0; b <= lastBar && bars[i + b]; b++) {
                if (!isInScale(midi, bars[i + b].tonality)) wrong.push(`${preset.id} ${instrument} bar ${i}+${b}: ${midi}`)
              }
            }
          })
        }
      }
    }
    expect(wrong).toEqual([])
    expect(notes).toBeGreaterThan(10_000)
  })

  it('changes harmony and melody with the mood, not only the sound', () => {
    for (const preset of PRESETS) {
      const params: ParamsOverride = { density: 1, drives: { lead: { level: 3 } } }
      const pitches = (emotion: EmotionId, id: InstrumentId) =>
        [1, 2, 3, 4, 5, 6].flatMap((seed) => notesOf(journey(preset, [emotion, emotion], params, seed), id).map((n) => n.midi))
      const classes = (emotion: EmotionId) => [...new Set(pitches(emotion, 'atmos').map((m) => m % 12))].sort().join()
      expect(new Set(EMOTIONS.map(classes)).size, preset.id).toBeGreaterThanOrEqual(4)
      const [despair, , neutral, , euphoria] = EMOTIONS.map((emotion) => mean(pitches(emotion, 'lead')))
      expect(despair).toBeLessThan(neutral)
      expect(neutral).toBeLessThan(euphoria)
    }
  })

  it('lets phrases fall in Melancholy and rise in Optimism', () => {
    const slope = (emotion: EmotionId) => {
      const steps: number[] = []
      for (const preset of PRESETS) {
        for (let seed = 1; seed <= 12; seed++) {
          const phrase = createPhrase(context(preset, { mood: makeMood({ emotion }), drives: { lead: { level: 4 } } }, undefined, seed), 0)
          const { notes } = phrase.lead
          steps.push(notes[notes.length - 1].degree - notes[0].degree)
        }
      }
      return mean(steps)
    }
    expect(slope('melancholy')).toBeLessThan(-1)
    expect(slope('optimism')).toBeGreaterThan(1)
  })

  it('sounds different in a violent crash and a violent rally', () => {
    for (const preset of PRESETS) {
      const params: ParamsOverride = { density: 1, allDrives: { level: 4, energy: 1 }, mood: { energy: 1, energyLevel: 4 } as never }
      const crash = journey(preset, ['despair', 'despair'], params)
      const rally = journey(preset, ['euphoria', 'euphoria'], params)
      const rhythm = (bars: BarPattern[]) => notesOf(bars, 'perc').map((e) => [e.step, e.midi])
      // Same intensity, same drums, other notes.
      expect(rhythm(crash)).toEqual(rhythm(rally))
      expect(crash[0].tonality.scale).not.toBe(rally[0].tonality.scale)
      expect(notesOf(crash, 'atmos').map((e) => e.midi)).not.toEqual(notesOf(rally, 'atmos').map((e) => e.midi))
    }
  })

  it('keeps the beat, the bass rhythm and the sounds of the genre in every state', () => {
    for (const preset of PRESETS) {
      for (const emotion of EMOTIONS) {
        const bars = journey(preset, [emotion], { density: 1, allDrives: { level: 3 } })
        const kicks = bars[0].events.filter((e) => e.drum === 'kick').map((e) => e.step)
        preset.drums.kick.forEach((velocity, step) => {
          if (velocity > 0) expect(kicks).toContain(step)
        })
        expect(bars[0].events.filter((e) => e.instrument === 'bass').map((e) => e.step)).toEqual([...preset.bass.rhythms[3]])
      }
    }
  })

  it('brings the melody back in the form A A B A, and never leaves it in Neutral', () => {
    for (const preset of PRESETS) {
      const form = (emotion: EmotionId) => {
        const bars = journey(preset, Array<EmotionId>(5).fill(emotion), { drives: { lead: { level: 4 } } })
        const phrases = [0, 1, 2, 3, 4].map((i) => notesOf(bars.slice(i * 4, i * 4 + 4), 'lead').map((e) => [e.step, e.midi]))
        return phrases.map((phrase) => phrases.findIndex((other) => JSON.stringify(other) === JSON.stringify(phrase)))
      }
      expect(form('neutral'), preset.id).toEqual([0, 0, 0, 0, 4])
      expect(form('optimism'), preset.id).toEqual([0, 0, 2, 0, 4])
    }
  })

  it('repeats a one-bar hook, and a busier market only adds notes to it', () => {
    for (const preset of PRESETS) {
      for (const emotion of EMOTIONS) {
        const tune = (level: number) => {
          const { notes } = createPhrase(context(preset, { mood: makeMood({ emotion }), drives: { lead: { level } } }), 0).lead
          const bar = (index: number) => notes.filter((n) => Math.floor(n.step / 16) === index).map((n) => `${n.step % 16}:${n.degree}`)
          return [bar(0), bar(1)]
        }
        const [first, second] = tune(4)
        expect(first).toEqual(expect.arrayContaining(second))
        expect(first.length - second.length).toBeLessThanOrEqual(1)
        for (const level of [0, 1, 2, 3]) expect(first).toEqual(expect.arrayContaining(tune(level)[0]))
      }
    }
  })

  it('lets nothing rub against the chord', () => {
    const wrong: string[] = []
    for (const preset of PRESETS) {
      for (const state of MARKET_STATES) {
        for (const pattern of journey(preset, EVERYTHING, state, 5)) {
          const pitch = (step: number) => degreeToMidi(pattern.tonality, pattern.chordDegree + step, 0) + pattern.tonality.root
          const triad = [0, 2, 4].map((step) => pitch(step) % 12)
          for (const { drum, midi, instrument } of pattern.events) {
            if (drum || triad.includes(midi % 12)) continue
            if (triad.some((tone) => (midi - tone + 120) % 12 === 1)) wrong.push(`${preset.id} ${instrument} bar ${pattern.bar}: ${midi}`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
  })

  it('keeps the bass on root, fifth and octave, so the chords are heard', () => {
    for (const preset of PRESETS) {
      for (const pattern of journey(preset, EVERYTHING, { density: 1, allDrives: { level: 4, colorLevel: 2 } })) {
        const tones = [0, 4].map((step) => (degreeToMidi(pattern.tonality, pattern.chordDegree + step, 0) + pattern.tonality.root) % 12)
        const notes = notesOf([pattern], 'bass')
        // The last note of a phrase leads back to the tonic.
        for (const note of pattern.barInPhrase === 3 ? notes.slice(0, -1) : notes) expect(tones).toContain(note.midi % 12)
      }
    }
  })

  it('plays fills more often as energy rises, and none in genres without fills', () => {
    const fills = (preset: PresetDefinition, energyLevel: number, colorLevel: 0 | 1 | 2 = 1) =>
      [0, 1, 2, 3].filter((index) => {
        const ctx = context(preset, { mood: makeMood({ energyLevel }), drives: { perc: { colorLevel } } })
        return createPhrase(ctx, index).perc.fills
      }).length
    expect([0, 2, 4].map((level) => fills(getPreset('darkTechno'), level))).toEqual([1, 2, 4])
    // The volatility of HYPE still has a say.
    expect([0, 1, 2].map((color) => fills(getPreset('darkTechno'), 2, color as 0 | 1 | 2))).toEqual([1, 2, 4])
    const without = PRESETS.filter((preset) => preset.drums.fill === 'none')
    for (const preset of without) expect(fills(preset, 4)).toBe(0)
  })

  it('makes the same decisions for the same input', () => {
    for (const preset of PRESETS) {
      expect(journey(preset, EVERYTHING, MARKET_STATES[2], 9)).toEqual(journey(preset, EVERYTHING, MARKET_STATES[2], 9))
    }
  })
})

describe('vibes', () => {
  const inVibe = (vibe: VibeId, more: Partial<ReturnType<typeof makeMood>> = {}) => ({ vibe, ...more }) as never
  const line = (patterns: BarPattern[], id: InstrumentId) => patterns.map((pattern) => notesOf([pattern], id).map((e) => [e.step, e.midi]))

  it('keeps every vibe in the scale of its bar and in range, whatever the market does', () => {
    // One assertion for all notes: hundreds of thousands of them would take seconds.
    const wrong: string[] = []
    let notes = 0
    for (const preset of PRESETS) {
      for (const vibe of VIBE_IDS) {
        for (const state of MARKET_STATES) {
          for (const pattern of journey(preset, EVERYTHING, { ...state, mood: inVibe(vibe, { energyLevel: 4, surge: 1 }) }, 3)) {
            for (const { drum, instrument, midi, step, length, velocity } of pattern.events) {
              if (drum) continue
              notes++
              const inRange = midi >= 24 && midi <= (instrument === 'bass' ? 55 : 100)
              const wellFormed = step >= 0 && step < STEPS_PER_BAR && length > 0 && velocity > 0 && velocity <= 1
              if (isInScale(midi, pattern.tonality) && inRange && wellFormed) continue
              wrong.push(`${preset.id} ${vibe} ${instrument} bar ${pattern.bar}: ${JSON.stringify({ midi, step, length, velocity })}`)
            }
          }
        }
      }
    }
    expect(wrong).toEqual([])
    expect(notes).toBeGreaterThan(10_000)
  })

  it('changes chords, melody and bass, but never the drums', () => {
    for (const preset of PRESETS) {
      for (const emotion of EMOTIONS) {
        const play = (vibe: VibeId) => journey(preset, [emotion, emotion], { density: 1, allDrives: { level: 3 }, mood: inVibe(vibe) })
        const all = VIBE_IDS.map(play)
        for (const id of ['atmos', 'lead', 'bass'] as const) {
          const versions = new Set(all.map((bars) => JSON.stringify(line(bars, id))))
          // Ambient's bass has one or two notes per bar, so two vibes may agree there.
          expect(versions.size, `${preset.id} ${emotion} ${id}`).toBeGreaterThanOrEqual(id === 'bass' ? 3 : 5)
        }
        for (const id of ['perc', 'hats'] as const) {
          for (const bars of all) expect(notesOf(bars, id)).toEqual(notesOf(all[0], id))
        }
      }
    }
  })

  it('gives every vibe the melody and the bass it promises', () => {
    const bars = (vibe: VibeId, emotion: EmotionId = 'neutral', seed = 1) =>
      journey(getPreset('cyberpunk'), [emotion], { density: 1, allDrives: { level: 3 }, mood: inVibe(vibe) }, seed)
    const lead = (pattern: BarPattern) => notesOf([pattern], 'lead')

    // Underground: a few notes, then a bar of silence.
    const underground = bars('underground')
    expect(underground.map((bar) => lead(bar).length)).toEqual([3, 0, 3, 0])

    // Epic: the last bar of a phrase is higher than the first, and the bass jumps in octaves.
    const rise = [1, 2, 3, 4, 5, 6].map((seed) => {
      const epic = bars('epic', 'neutral', seed)
      return mean(lead(epic[3]).map((e) => e.midi)) - mean(lead(epic[0]).map((e) => e.midi))
    })
    expect(mean(rise)).toBeGreaterThan(3)
    for (const bar of bars('epic').slice(0, 3)) {
      const [first, second] = notesOf([bar], 'bass')
      expect(second.midi - first.midi).toBe(12)
    }

    // Soul: nothing on the beat, and the bass arrives at the next chord by step.
    const soul = bars('soul')
    for (const bar of soul) for (const { step } of lead(bar)) expect(step % 4).not.toBe(0)
    for (const [i, bar] of soul.slice(0, 3).entries()) {
      const last = notesOf([bar], 'bass').at(-1)!
      expect(Math.abs(notesOf([soul[i + 1]], 'bass')[0].midi - last.midi)).toBeLessThanOrEqual(2)
    }

    // Weird: every phrase has a melody of its own, even in Neutral.
    const weird = journey(getPreset('cyberpunk'), ['neutral', 'neutral'], { mood: inVibe('weird') })
    expect(line(weird.slice(4), 'lead')).not.toEqual(line(weird.slice(0, 4), 'lead'))
  })

  it('says on the labels what it plays', () => {
    for (const preset of PRESETS) {
      for (const vibe of VIBE_IDS) {
        for (const level of [0, 2, 4]) {
          const ctx = context(preset, { density: 1, allDrives: { level }, mood: makeMood({ vibe }) })
          const phrase = createPhrase(ctx, 0)
          const bar = [composeBar(ctx, phrase, 0)]
          const number = (id: InstrumentId) => Number(/\d+/.exec(describeInstrumentState(id, preset, ctx.params))![0])
          expect(phrase.lead.notes.length, `${preset.id} ${vibe} lead ${level}`).toBe(number('lead'))
          expect(notesOf(bar, 'bass').length, `${preset.id} ${vibe} bass ${level}`).toBe(number('bass'))
          expect(notesOf(bar, 'arp').length, `${preset.id} ${vibe} arp ${level}`).toBe(number('arp'))
        }
      }
    }
  })
})

describe('drum & bass', () => {
  const DNB = (['dancefloorDnb', 'neurofunk', 'liquidDnb'] as const).map(getPreset)
  const drumsOf = (bar: BarPattern, sound: string) => bar.events.filter((e) => e.drum === sound)

  it('keeps the broken beat in every bar, whatever the market and the fills do', () => {
    for (const preset of DNB) {
      for (const state of MARKET_STATES) {
        for (const bars of [render(context(preset, state), 16), journey(preset, EVERYTHING, state)]) {
          for (const bar of bars) {
            const name = `${preset.id} bar ${bar.bar}`
            const kicks = drumsOf(bar, 'kick').map((e) => e.step)
            expect(kicks, name).toEqual(expect.arrayContaining([0, 10]))
            // Extra kicks come and go, but the beat never turns into four on the floor.
            for (const step of [4, 8, 12]) expect(kicks, name).not.toContain(step)
            const loud = drumsOf(bar, 'snare').filter((e) => e.step === 4 || e.step === 12)
            expect(loud.map((e) => e.step), name).toEqual([4, 12])
            for (const { velocity } of loud) expect(velocity, name).toBeGreaterThan(0.65)
          }
        }
      }
    }
  })

  it('adds quiet snares between the loud ones as energy rises', () => {
    for (const preset of DNB) {
      const quiet = (energy: number) => {
        const bars = render(context(preset, { density: 0.5, drives: { perc: { level: 2, energy, colorLevel: 0 } } }), 4)
        return bars.flatMap((bar) => drumsOf(bar, 'snare')).filter((e) => e.step !== 4 && e.step !== 12)
      }
      expect(quiet(1).length, preset.id).toBeGreaterThan(quiet(0).length)
      for (const { velocity } of quiet(1)) expect(velocity).toBeLessThan(0.4)
    }
  })

  it('moves bass, lead and arpeggio at half the speed of the drums', () => {
    for (const preset of DNB) {
      for (const state of MARKET_STATES) {
        for (const bar of [...render(context(preset, state), 8), ...journey(preset, EVERYTHING, state)]) {
          const between = bar.events.filter((e) => ['bass', 'lead', 'arp'].includes(e.instrument) && e.step % 2 === 1)
          expect(between, `${preset.id} bar ${bar.bar}`).toEqual([])
        }
      }
    }
  })

  it('gives every chord of a simple loop two bars', () => {
    for (const { id, mood } of DNB) {
      for (const emotion of EMOTIONS) {
        const [a, b, c, d] = mood.progressions[emotion][0]
        expect([a === b, c === d], `${id} ${emotion}`).toEqual([true, true])
      }
    }
  })

  it('plays sevenths and ninths in Liquid even when the market is calm', () => {
    const chords = (id: PresetDefinition['id'], params: ParamsOverride) =>
      render(context(getPreset(id), { tensionLevel: 0, ...params }), 1)[0].events.filter((e) => e.instrument === 'atmos').length
    for (const emotion of EMOTIONS) {
      expect(chords('liquidDnb', { mood: makeMood({ emotion }) }), emotion).toBeGreaterThanOrEqual(4)
      expect(chords('dancefloorDnb', { mood: makeMood({ emotion }) }), emotion).toBe(3)
    }
    expect(chords('liquidDnb', {})).toBe(5)
  })
})
