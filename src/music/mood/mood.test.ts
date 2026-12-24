import { describe, expect, it } from 'vitest'
import { makeMood, makeSentiment } from '../../test/fixtures'
import type { SentimentOverride } from '../../test/fixtures'
import { PRESETS, getPreset } from '../presets'
import { SCALE_IDS, degreeToMidi, isInScale } from '../theory'
import type { ModeId, ScaleId } from '../theory'
import { EMOTIONS, classifyMood, emotionIndex, nextEmotion } from './emotions'
import type { EmotionId } from './emotions'
import { DEFAULT_MOOD_CONFIG, DEFAULT_MOOD_SETTINGS, MoodEngine } from './engine'
import type { MoodOutput, MoodSettings } from './engine'
import { fittingSteps, pivotDegrees, planHarmony, tonalityFor, voiceChord } from './harmony'
import type { PhraseHarmony } from './harmony'
import { DEVELOPMENT_LEVELS } from './profiles'
import { moodTone, plainTone } from './tone'
import { VIBES, VIBE_IDS } from './vibes'

const TICK = 500

describe('emotional states', () => {
  it('gives a score on a boundary to the state nearer to Neutral', () => {
    const cases: [number, EmotionId][] = [
      [-100, 'despair'],
      [-60.01, 'despair'],
      [-60, 'melancholy'],
      [-20.01, 'melancholy'],
      [-20, 'neutral'],
      [0, 'neutral'],
      [20, 'neutral'],
      [20.01, 'optimism'],
      [60, 'optimism'],
      [60.01, 'euphoria'],
      [100, 'euphoria'],
    ]
    for (const [mood, emotion] of cases) expect([mood, classifyMood(mood)]).toEqual([mood, emotion])
  })

  it('needs a margin beyond the boundary to leave a state, in both directions', () => {
    const margins = { darker: 5, brighter: 5 }
    expect(nextEmotion(-24, 'neutral', margins)).toBe('neutral')
    expect(nextEmotion(-26, 'neutral', margins)).toBe('melancholy')
    expect(nextEmotion(-16, 'melancholy', margins)).toBe('melancholy')
    expect(nextEmotion(-14, 'melancholy', margins)).toBe('neutral')
    expect(nextEmotion(90, 'despair', margins)).toBe('euphoria')
  })
})

/** Feeds one sentiment for a while and returns the last output and all changes of state. */
function run(engine: MoodEngine, seconds: number, sentiment: SentimentOverride, settings: Partial<MoodSettings> = {}, simulated = false) {
  let out!: MoodOutput
  const changes: string[] = []
  for (let i = 0; i < (seconds * 1000) / TICK; i++) {
    out = engine.update(makeSentiment(sentiment), { ...DEFAULT_MOOD_SETTINGS, ...settings }, TICK, simulated)
    if (out.change.emotion) changes.push(out.change.emotion.to)
  }
  return { out, changes }
}

describe('MoodEngine', () => {
  it('waits for a confirmation, shorter for a strong move', () => {
    const marginal = new MoodEngine()
    expect(run(marginal, 5, { mood: -27 }).changes).toEqual([])
    expect(run(marginal, 3, { mood: -27 }).changes).toEqual(['melancholy'])
    const strong = new MoodEngine()
    expect(run(strong, 3, { mood: -90 }).changes).toEqual(['despair'])
  })

  it('stays in a state for a minimum time', () => {
    const engine = new MoodEngine()
    run(engine, 10, { mood: -50 })
    const early = run(engine, 30, { mood: 50 })
    expect(early.changes).toEqual([])
    expect(early.out.report).toMatchObject({ emotion: 'melancholy', candidate: 'optimism' })
    expect(early.out.report.waitingMs).toBeGreaterThan(0)
    expect(run(engine, 15, { mood: 50 }).changes).toEqual(['optimism'])
  })

  it('never oscillates when the mood hovers at a boundary', () => {
    const engine = new MoodEngine()
    let changes = 0
    for (let i = 0; i < 1_200; i++) changes += run(engine, 0.5, { mood: -20 + 8 * Math.sin(i / 3) }).changes.length
    expect(changes).toBeLessThanOrEqual(1)
  })

  it('makes a change against the longer trend harder', () => {
    const against = new MoodEngine()
    expect(run(against, 60, { mood: -27, windows: { slow: { mood: 40 } } }).changes).toEqual([])
    const along = new MoodEngine()
    expect(run(along, 60, { mood: -27, windows: { slow: { mood: -40 } } }).changes).toEqual(['melancholy'])
  })

  it('waits while the data warms up and holds everything while it is stale', () => {
    const engine = new MoodEngine()
    const warming = run(engine, 60, { mood: -90, confidence: 0.6 })
    expect(warming.changes).toEqual([])
    expect(warming.out.report.status).toBe('warming')
    const live = run(engine, 60, { mood: -90 }).out
    expect(live.report).toMatchObject({ status: 'live', emotion: 'despair' })
    const stale = run(engine, 300, { mood: 0, available: false }).out
    expect(stale.report.status).toBe('stale')
    expect(stale.params).toEqual(live.params)
  })

  it('reports bursts of the fast window without touching the state', () => {
    const engine = new MoodEngine()
    run(engine, 20, {})
    const { out, changes } = run(engine, 10, { windows: { fast: { mood: -70 } } })
    expect(out.params).toMatchObject({ emotion: 'neutral', surge: -1 })
    expect(changes).toEqual([])
    expect(run(engine, 20, {}).out.params.surge).toBe(0)
  })

  it('develops the harmony when the slow window agrees', () => {
    const develop = (slow: number) => run(new MoodEngine(), 60, { mood: -45, windows: { slow: { mood: slow } } }).out.params.development
    expect([develop(0), develop(-30), develop(-60)]).toEqual([0, 1, 2])
  })

  it('applies the sensitivities around neutral', () => {
    const settled = (settings: Partial<MoodSettings>) => run(new MoodEngine(), 60, { mood: 30, energy: 80 }, settings).out.report
    expect(settled({ moodSensitivity: 0 })).toMatchObject({ mood: 0, emotion: 'neutral' })
    expect(settled({ moodSensitivity: 2 }).mood).toBeCloseTo(60, 0)
    expect(settled({ energySensitivity: 0 }).energy).toBeCloseTo(50, 0)
    expect(settled({ energySensitivity: 2 }).energy).toBeCloseTo(100, 0)
  })

  it('follows a mood set by hand at once, but only with simulated data', () => {
    const override = { mood: 85, energy: 90 }
    const simulated = run(new MoodEngine(), 0.5, { mood: -90 }, { override }, true)
    expect(simulated.out.report).toMatchObject({ status: 'override', emotion: 'euphoria' })
    const live = run(new MoodEngine(), 60, { mood: -90 }, { override }, false)
    expect(live.out.report).toMatchObject({ status: 'live', emotion: 'despair' })
  })

  it('forgets the old market on reset', () => {
    const engine = new MoodEngine()
    run(engine, 60, { mood: -90, energy: 100 })
    engine.reset()
    expect(run(engine, 0.5, {}).out.params).toMatchObject({ emotion: 'neutral', mood: 0, energy: 0.5, energyLevel: 2 })
  })

  it('holds the energy level for a while', () => {
    const engine = new MoodEngine()
    let changes = 0
    for (let i = 0; i < 240; i++) {
      const out = engine.update(makeSentiment({ energy: i % 2 ? 95 : 5 }), DEFAULT_MOOD_SETTINGS, TICK, false)
      if (out.change.energyLevel) changes++
    }
    expect(changes).toBeLessThanOrEqual(1 + (240 * TICK) / DEFAULT_MOOD_CONFIG.holdMs)
  })
})

/** From dark to bright. Harmonic minor is minor with a sharper pull to the tonic. */
const LADDER: ScaleId[] = ['locrian', 'phrygian', 'harmonicMinor', 'minor', 'dorian', 'mixolydian', 'major', 'lydian']
const brightness = (scale: ScaleId) => LADDER.indexOf(scale)

describe('mood profiles', () => {
  it.each(PRESETS)('$name gets brighter with every state, and has its own colours', ({ mood }) => {
    for (let i = 1; i < EMOTIONS.length; i++) {
      expect(brightness(mood.modes[EMOTIONS[i]])).toBeGreaterThanOrEqual(brightness(mood.modes[EMOTIONS[i - 1]]))
    }
    expect(brightness(mood.modes.euphoria) - brightness(mood.modes.despair)).toBeGreaterThanOrEqual(3)
    for (const emotion of EMOTIONS) {
      expect(mood.progressions[emotion]).toHaveLength(DEVELOPMENT_LEVELS)
      for (const progression of mood.progressions[emotion]) {
        expect(progression).toHaveLength(4)
        // Every phrase begins on the common tonic, goes somewhere, and ends on a chord that leads back.
        expect(progression[0]).toBe(0)
        expect(new Set(progression).size).toBeGreaterThanOrEqual(2)
        expect(progression[3]).not.toBe(0)
      }
    }
  })

  it('uses major and minor chords only, no diminished or augmented ones', () => {
    for (const { id, mood } of PRESETS) {
      for (const emotion of EMOTIONS) {
        const tonality = { root: 0, scale: mood.modes[emotion] }
        for (const degree of mood.progressions[emotion].flat()) {
          const [root, third, fifth] = [0, 2, 4].map((step) => degreeToMidi(tonality, degree + step, 0))
          expect(fifth - root, `${id} ${emotion} ${degree}`).toBe(7)
          expect([3, 4]).toContain(third - root)
        }
      }
    }
  })

  it('differs between the genres', () => {
    const profiles = PRESETS.map(({ mood }) => JSON.stringify([mood.modes, mood.progressions]))
    expect(new Set(profiles).size).toBe(PRESETS.length)
  })

  it.each(PRESETS)('$name can lead to every neighbouring state through common chords', ({ mood }) => {
    for (let i = 1; i < EMOTIONS.length; i++) {
      expect(pivotDegrees(mood.modes[EMOTIONS[i - 1]], mood.modes[EMOTIONS[i]]).length).toBeGreaterThan(0)
    }
  })
})

describe('vibes', () => {
  it('has loops of major and minor chords for every mode, from the tonic and back to it', () => {
    for (const id of VIBE_IDS) {
      for (const [scale, loops] of Object.entries(VIBES[id].loops ?? {}) as [ModeId, number[][]][]) {
        expect(loops).toHaveLength(DEVELOPMENT_LEVELS)
        expect(new Set(loops.map(String)).size).toBe(DEVELOPMENT_LEVELS)
        for (const loop of loops) {
          expect(loop).toHaveLength(4)
          expect(loop[0]).toBe(0)
          expect(loop[3], `${id} ${scale} ${loop}`).not.toBe(0)
          for (const degree of loop) {
            const tonality = { root: 0, scale }
            const fifth = degreeToMidi(tonality, degree + 4, 0) - degreeToMidi(tonality, degree, 0)
            expect(fifth, `${id} ${scale} ${degree}`).toBe(7)
          }
        }
      }
    }
  })
})

describe('harmony planning', () => {
  const plan = (id: Parameters<typeof getPreset>[0], emotion: EmotionId, previous: PhraseHarmony | null, tensionLevel = 0) => {
    const preset = getPreset(id)
    return planHarmony(
      {
        profile: preset.mood,
        tonality: preset.tonality,
        mood: makeMood({ emotion }),
        tensionLevel,
        richness: preset.richness,
        register: preset.atmos.register,
      },
      previous,
    )
  }

  it('leads from one state to the next with chords both modes have', () => {
    for (const { id, mood } of PRESETS) {
      for (let i = 1; i < EMOTIONS.length; i++) {
        for (const [from, to] of [[EMOTIONS[i - 1], EMOTIONS[i]], [EMOTIONS[i], EMOTIONS[i - 1]]] as const) {
          const phrase = plan(id, to, plan(id, from, null))
          expect(phrase).toMatchObject({ emotion: to, from })
          expect(phrase.bars.map((b) => b.tonality.scale)).toEqual([mood.modes[from], mood.modes[from], mood.modes[to], mood.modes[to]])
          const common = pivotDegrees(mood.modes[from], mood.modes[to])
          expect(common).toContain(phrase.bars[2].degree)
          expect(common).toContain(phrase.bars[3].degree)
          // The key never moves, and the new state opens on its tonic.
          expect(new Set(phrase.bars.map((b) => b.tonality.root)).size).toBe(1)
          expect(plan(id, to, phrase).bars[0].degree).toBe(0)
        }
      }
    }
  })

  it('crosses at most two states per phrase, however violent the market', () => {
    const start = plan('minimalTechno', 'despair', null)
    const first = plan('minimalTechno', 'euphoria', start)
    expect(first).toMatchObject({ from: 'despair', emotion: 'neutral' })
    const second = plan('minimalTechno', 'euphoria', first)
    expect(second).toMatchObject({ from: 'neutral', emotion: 'euphoria' })
    expect(plan('minimalTechno', 'euphoria', second).from).toBeNull()
  })

  it('states root, third and fifth of every chord and adds only colours that fit', () => {
    for (const { id } of PRESETS) {
      for (const emotion of EMOTIONS) {
        for (const tensionLevel of [0, 1, 3]) {
          for (const { tonality, degree, voicing } of plan(id, emotion, null, tensionLevel).bars) {
            const root = degreeToMidi(tonality, degree, 0) + tonality.root
            const intervals = new Set(voicing.map((midi) => (((midi - root) % 12) + 12) % 12))
            const major = intervals.has(4)
            expect(intervals.has(0) && intervals.has(7) && (major || intervals.has(3)), `${id} ${emotion} ${degree}`).toBe(true)
            // No flat ninth, and a major seventh only over a major third.
            expect(intervals.has(1)).toBe(false)
            if (intervals.has(11)) expect(major).toBe(true)
          }
        }
      }
    }
  })

  it('leaves out a seventh or ninth where it would be sour', () => {
    const all = [0, 9, 4, 6, 8]
    expect(fittingSteps({ root: 0, scale: 'major' }, 0, all)).toEqual(all)
    // The third degree of major and the first of Phrygian have a flat ninth.
    expect(fittingSteps({ root: 0, scale: 'major' }, 2, all)).toEqual([0, 9, 4, 6])
    expect(fittingSteps({ root: 0, scale: 'phrygian' }, 0, all)).toEqual([0, 9, 4, 6])
    // Harmonic minor has a major seventh over its minor tonic.
    expect(fittingSteps({ root: 0, scale: 'harmonicMinor' }, 0, all)).toEqual([0, 9, 4, 8])
  })

  it('holds a chord that stays for another bar', () => {
    const { bars } = plan('darkTechno', 'neutral', null, 1)
    expect(bars.map((b) => b.degree)).toEqual([0, 0, 5, 5])
    expect(bars[1].voicing).toEqual(bars[0].voicing)
    expect(bars[3].voicing).toEqual(bars[2].voicing)
  })

  it('leads the voices smoothly, also across a change of mood', () => {
    let total = 0
    let chords = 0
    for (const { id } of PRESETS) {
      let previous: PhraseHarmony | null = null
      let last: readonly number[] | null = null
      const path: EmotionId[] = ['neutral', 'melancholy', 'melancholy', 'despair', 'melancholy', 'neutral', 'optimism', 'euphoria', 'euphoria']
      for (const emotion of path) {
        const phrase: PhraseHarmony = plan(id, emotion, previous, 1)
        for (const { voicing, tonality } of phrase.bars) {
          expect(voicing.every((midi) => isInScale(midi, tonality))).toBe(true)
          expect(new Set(voicing).size).toBe(voicing.length)
          if (last) {
            const moves = voicing.map((midi) => Math.min(...last!.map((other) => Math.abs(other - midi))))
            expect(Math.max(...moves)).toBeLessThanOrEqual(7)
            total += moves.reduce((sum, move) => sum + move, 0) / moves.length
            chords++
          }
          last = voicing
        }
        previous = phrase
      }
    }
    // On average a voice moves by less than a whole tone.
    expect(total / chords).toBeLessThan(2)
  })

  it('keeps a scale chosen by hand, but still changes the chords', () => {
    const preset = getPreset('deepHouse')
    const chosen = { root: 4, scale: 'majorPentatonic' } as const
    expect(tonalityFor(preset.mood, chosen, 'despair', false)).toEqual(chosen)
    expect(tonalityFor(preset.mood, chosen, 'despair', true)).toEqual({ root: 4, scale: preset.mood.modes.despair })
    for (const scale of SCALE_IDS) {
      let previous: PhraseHarmony | null = null
      for (const emotion of EMOTIONS) {
        previous = planHarmony(
          { profile: preset.mood, tonality: { root: 4, scale }, mood: makeMood({ emotion, followMode: false }), tensionLevel: 2, register: 60 },
          previous,
        )
        for (const bar of previous.bars) expect(bar.voicing.every((midi) => isInScale(midi, { root: 4, scale }))).toBe(true)
      }
    }
  })

  it('keeps chords in a playable register over many changes', () => {
    let voicing: number[] | null = null
    for (let i = 0; i < 200; i++) {
      voicing = voiceChord({ root: 9, scale: 'minor' }, (i * 5) % 7, [0, 9, 4, 6], 57, voicing)
      expect(voicing).toHaveLength(4)
      expect(voicing[0]).toBeGreaterThanOrEqual(45)
      expect(voicing[3]).toBeLessThanOrEqual(78)
    }
  })
})

describe('mood and timbre', () => {
  it('opens the sound with the mood and moves it closer with energy', () => {
    for (const preset of PRESETS) {
      const tone = (mood: number, energy = 0.5) => moodTone(preset, makeMood({ mood, energy }))
      expect(tone(-1).trebleDb).toBeLessThan(tone(0).trebleDb)
      expect(tone(1).trebleDb).toBeGreaterThan(tone(0).trebleDb)
      expect(tone(1).dampingHz).toBeGreaterThan(tone(-1).dampingHz)
      expect(tone(0, 0).space).toBeGreaterThan(tone(0, 1).space)
      expect(tone(-1, 1).resonance).toBeGreaterThan(tone(1, 1).resonance)
      expect(tone(-1, 1).resonance).toBeLessThan(4)
    }
  })

  it('leaves the sound alone while the engine is off', () => {
    expect(plainTone(0.5)).toEqual({ trebleDb: 0, resonance: 0.9, sweep: 0.5, space: 1, dampingHz: 20_000 })
  })

  it('orders the states from dark to bright', () => {
    expect(EMOTIONS.map(emotionIndex)).toEqual([0, 1, 2, 3, 4])
  })
})
