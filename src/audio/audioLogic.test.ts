import { describe, expect, it } from 'vitest'
import { PRESETS, getPreset } from '../music/presets'
import { INSTRUMENTS, STEPS_PER_BAR } from '../music/types'
import type { BarPattern } from '../music/types'
import { EMOTIONS } from '../music/mood/emotions'
import { VIBE_IDS } from '../music/mood/vibes'
import type { VibeId } from '../music/mood/vibes'
import { makeMood, makeParams } from '../test/fixtures'
import { LIMITER_THRESHOLD_DB, MAX_GAIN, OUTPUT_CEILING, channelGains, defaultMix, faderToGain, panPosition, softClip } from './mixer'
import type { MixState } from './mixer'
import { Sequencer } from './sequencer'
import type { StepFrame } from './sequencer'

function sequencer(seed = 1): Sequencer {
  const preset = getPreset('minimalTechno')
  return new Sequencer({ preset, tonality: preset.tonality, seed, params: makeParams({ density: 0.8 }) })
}

function run(s: Sequencer, steps: number): StepFrame[] {
  return Array.from({ length: steps }, () => s.advance())
}

describe('instrument mute and solo', () => {
  const mixWith = (edit: (mix: MixState) => void): MixState => {
    const mix = defaultMix()
    edit(mix)
    return mix
  }

  it('passes every channel at its fader level by default', () => {
    const gains = channelGains(defaultMix())
    for (const id of INSTRUMENTS) expect(gains[id]).toBeCloseTo(0.64, 10)
  })

  it('silences a muted channel and leaves the others alone', () => {
    const gains = channelGains(mixWith((m) => (m.bass.mute = true)))
    expect(gains.bass).toBe(0)
    for (const id of INSTRUMENTS.filter((i) => i !== 'bass')) expect(gains[id]).toBeGreaterThan(0)
  })

  it('lets only soloed channels through', () => {
    const gains = channelGains(
      mixWith((m) => {
        m.lead.solo = true
        m.arp.solo = true
      }),
    )
    expect(gains.lead).toBeGreaterThan(0)
    expect(gains.arp).toBeGreaterThan(0)
    for (const id of ['perc', 'hats', 'bass', 'atmos'] as const) expect(gains[id]).toBe(0)
  })

  it('lets mute win over solo', () => {
    const gains = channelGains(
      mixWith((m) => {
        m.lead.solo = true
        m.lead.mute = true
      }),
    )
    // The only soloed channel is muted, so nothing is audible.
    for (const id of INSTRUMENTS) expect(gains[id]).toBe(0)
  })

  it('restores all channels when solo is released', () => {
    const mix = mixWith((m) => (m.hats.solo = true))
    expect(channelGains(mix).bass).toBe(0)
    mix.hats.solo = false
    expect(channelGains(mix).bass).toBeGreaterThan(0)
  })
})

describe('volume safety limits', () => {
  it('never exceeds unity gain and never goes negative', () => {
    expect(MAX_GAIN).toBe(1)
    for (const position of [-1, 0, 0.5, 1, 1.5, 99, Infinity, -Infinity]) {
      const gain = faderToGain(position)
      expect(gain).toBeGreaterThanOrEqual(0)
      expect(gain).toBeLessThanOrEqual(1)
    }
    expect(faderToGain(1)).toBe(1)
    expect(faderToGain(0)).toBe(0)
  })

  it('treats invalid fader values as silence', () => {
    expect(faderToGain(NaN)).toBe(0)
    expect(channelGains({ ...defaultMix(), bass: { volume: NaN, mute: false, solo: false } }).bass).toBe(0)
  })

  it('uses a taper that is quieter than linear', () => {
    expect(faderToGain(0.5)).toBeCloseTo(0.25, 10)
  })

  it('limits the master output below full scale', () => {
    expect(LIMITER_THRESHOLD_DB).toBeLessThan(0)
  })
})

describe('output ceiling', () => {
  it('passes normal levels untouched and never exceeds the ceiling', () => {
    expect(softClip(0.5)).toBe(0.5)
    expect(softClip(-0.7)).toBe(-0.7)
    let previous = -Infinity
    for (let x = -4; x <= 4; x += 0.01) {
      const y = softClip(x)
      expect(Math.abs(y)).toBeLessThanOrEqual(OUTPUT_CEILING)
      expect(y).toBeGreaterThanOrEqual(previous)
      previous = y
    }
    expect(softClip(Infinity)).toBeCloseTo(OUTPUT_CEILING, 10)
    expect(softClip(NaN)).toBe(0)
  })
})

describe('polyphony', () => {
  /** Most voices sounding at once, counting release tails, over a range of market states and seeds. */
  function voicesNeeded(presetIndex: number, id: 'lead' | 'arp' | 'atmos', moods: VibeId | null = null): number {
    const preset = PRESETS[presetIndex]
    const { release } = preset.sound[id].envelope
    let most = 0
    for (const bpm of preset.bpmRange) {
      // The richest chords and two seeds are enough for the vibes: they differ in the loops.
      for (const tensionLevel of moods && moods !== 'pop' ? [3] : [0, 1, 2, 3]) {
        for (const seed of moods && moods !== 'pop' ? [1, 2] : [1, 2, 3, 4]) {
          const params = makeParams({ bpm, density: 1, tensionLevel, allDrives: { level: 4, energy: 1, colorLevel: 2 } })
          const s = new Sequencer({ preset, tonality: preset.tonality, params, seed })
          const stepSec = 15 / bpm
          const frames = moods
            ? EMOTIONS.flatMap((emotion) => {
                s.setParams({ ...params, mood: makeMood({ emotion, surge: 1, energyLevel: 4, development: 2, vibe: moods }) })
                return run(s, STEPS_PER_BAR * 8)
              })
            : run(s, STEPS_PER_BAR * 12)
          const spans = frames.flatMap((f) =>
            f.events
              .filter((e) => e.instrument === id)
              .map((e) => ({ from: f.absStep * stepSec, to: (f.absStep + e.length) * stepSec + release + 0.1 })),
          )
          for (const { from } of spans) most = Math.max(most, spans.filter((o) => o.from <= from && o.to > from).length)
        }
      }
    }
    return most
  }

  it.each(PRESETS.map((p, i) => [p.name, i] as const))('%s has a voice for every overlapping note', (_name, i) => {
    for (const id of ['lead', 'arp', 'atmos'] as const) {
      const { polyphony } = PRESETS[i].sound[id]
      // Single-voice parts are meant to cut the previous note off.
      if (polyphony > 1) expect(polyphony, id).toBeGreaterThanOrEqual(voicesNeeded(i, id))
    }
  })

  it.each(PRESETS.map((p, i) => [p.name, i] as const))('%s has enough voices for every mood and vibe and the changes between them', (_name, i) => {
    for (const id of ['lead', 'arp', 'atmos'] as const) {
      const { polyphony } = PRESETS[i].sound[id]
      if (polyphony === 1) continue
      for (const vibe of VIBE_IDS) expect(polyphony, `${id} ${vibe}`).toBeGreaterThanOrEqual(voicesNeeded(i, id, vibe))
    }
  })
})

describe('stereo placement', () => {
  const average = (id: Parameters<typeof panPosition>[0], stereo: number) => {
    let sum = 0
    for (let step = 0; step < 384; step++) sum += panPosition(id, stereo, step)
    return sum / 384
  }

  it('leans right with buyers, left with sellers, and stays in range', () => {
    for (const id of ['hats', 'lead', 'arp', 'atmos'] as const) {
      expect(average(id, 0.8)).toBeGreaterThan(average(id, 0) + 0.1)
      expect(average(id, -0.8)).toBeLessThan(average(id, 0) - 0.1)
      for (let step = 0; step < 256; step++) {
        expect(Math.abs(panPosition(id, 5, step))).toBeLessThanOrEqual(0.85)
      }
    }
  })

  it('keeps kick and bass in the centre', () => {
    for (const stereo of [-1, 0, 1]) {
      expect(panPosition('perc', stereo, 13)).toBeCloseTo(0, 10)
      expect(panPosition('bass', stereo, 13)).toBeCloseTo(0, 10)
    }
  })
})

describe('Sequencer', () => {
  it('counts sixteenths, bars and steps from the top', () => {
    const frames = run(sequencer(), 40)
    expect(frames.map((f) => f.absStep)).toEqual(Array.from({ length: 40 }, (_, i) => i))
    expect(frames[0]).toMatchObject({ bar: 0, step: 0 })
    expect(frames[15]).toMatchObject({ bar: 0, step: 15 })
    expect(frames[16]).toMatchObject({ bar: 1, step: 0 })
    expect(frames[39]).toMatchObject({ bar: 2, step: 7 })
  })

  it('composes one bar at a time and announces it on the downbeat', () => {
    const frames = run(sequencer(), 48)
    frames.forEach((frame) => {
      if (frame.step === 0) expect(frame.pattern?.bar).toBe(frame.bar)
      else expect(frame.pattern).toBeNull()
      for (const event of frame.events) expect(event.step).toBe(frame.step)
    })
    // Every composed note is delivered exactly once.
    const delivered = frames.reduce((n, f) => n + f.events.length, 0)
    const composed = frames.reduce((n, f) => n + (f.pattern?.events.length ?? 0), 0)
    expect(delivered).toBe(composed)
    expect(delivered).toBeGreaterThan(30)
  })

  it('plays the kick on the first step', () => {
    const [first] = run(sequencer(), 1)
    expect(first.events.some((e) => e.drum === 'kick')).toBe(true)
  })

  it('restarts from bar 1 with identical music after a reset (Stop then Play)', () => {
    const s = sequencer(5)
    const firstRun = run(s, 70)
    expect(s.position).toEqual({ absStep: 70, bar: 4, step: 6 })
    s.reset()
    expect(s.position).toEqual({ absStep: 0, bar: 0, step: 0 })
    const secondRun = run(s, 70)
    expect(secondRun).toEqual(firstRun)
  })

  it('is deterministic for a seed and changes with it', () => {
    const notes = (seed: number) => run(sequencer(seed), 64).map((f) => f.events)
    expect(notes(3)).toEqual(notes(3))
    expect(notes(3)).not.toEqual(notes(4))
  })

  it('applies parameter changes at the next bar, independently of the step clock', () => {
    const s = sequencer()
    const before = run(s, 4)
    s.setParams(makeParams({ bpm: 126, allDrives: { presence: 0 } }))
    // The tempo is reported immediately …
    const rest = run(s, STEPS_PER_BAR - 4)
    expect(rest[0].bpm).toBe(126)
    expect(before[0].bpm).toBe(124)
    // … the current bar still finishes as composed, and the next bar is silent.
    expect(rest.some((f) => f.events.length > 0)).toBe(true)
    const nextBar = run(s, STEPS_PER_BAR)
    expect(nextBar[0].pattern?.events).toEqual([])
    expect(nextBar.every((f) => f.events.length === 0)).toBe(true)
  })

  it('starts a fresh phrase at the next bar line when the preset or key changes', () => {
    const s = sequencer()
    run(s, STEPS_PER_BAR)
    s.setPreset(getPreset('ambient'))
    s.setTonality({ root: 2, scale: 'lydian' })
    const frames = run(s, STEPS_PER_BAR)
    // Ambient has a single soft kick on the downbeat instead of four on the floor.
    const kicks = frames.flatMap((f) => f.events).filter((e) => e.drum === 'kick')
    expect(kicks.length).toBeLessThan(4)
    expect(frames[0].pattern?.bar).toBe(1)
  })

  describe('changes by the listener', () => {
    const feel = (s: Sequencer, mood: Parameters<typeof makeMood>[0]) => s.setParams(makeParams({ density: 1, mood: makeMood(mood) }))
    const patterns = (s: Sequencer, bars: number) => run(s, STEPS_PER_BAR * bars).flatMap((f) => f.pattern ?? [])
    const notes = (pattern: BarPattern, lead: boolean) => pattern.events.filter((e) => (e.instrument === 'lead') === lead)

    it('brings in a new vibe on the next bar, with a chord of its own', () => {
      const preset = getPreset('darkTechno')
      const s = new Sequencer({ preset, tonality: preset.tonality, seed: 1, params: makeParams() })
      feel(s, { vibe: 'underground' })
      const [first] = patterns(s, 1)
      expect(first.harmony?.vibe).toBe('underground')
      feel(s, { vibe: 'weird' })
      const [second, third] = patterns(s, 2)
      expect(second).toMatchObject({ bar: 1, barInPhrase: 1, harmony: { vibe: 'weird' } })
      // The old pad may still ring, but the new vibe does not wait for the next change of chords.
      expect(second.events.some((e) => e.instrument === 'atmos')).toBe(true)
      expect(third.harmony).toEqual(second.harmony)
    })

    it('does not wait for the next phrase when the Mood Engine joins or leaves', () => {
      const s = sequencer()
      const [silent] = patterns(s, 1)
      expect(silent.harmony).toBeNull()
      // Play was pressed before the first market data arrived.
      feel(s, { vibe: 'epic' })
      expect(patterns(s, 1)[0]).toMatchObject({ bar: 1, harmony: { vibe: 'epic' } })
      s.setParams(makeParams())
      expect(patterns(s, 1)[0]).toMatchObject({ bar: 2, harmony: null })
    })

    it('replaces only the melody when asked for a new hook, for the whole section', () => {
      const [plain, asked] = [sequencer(), sequencer()]
      for (const s of [plain, asked]) feel(s, { emotion: 'neutral' })
      expect(patterns(asked, 1)).toEqual(patterns(plain, 1))
      asked.newHook()
      const before = patterns(plain, 11)
      const after = patterns(asked, 11)
      after.forEach((pattern, i) => {
        expect(notes(pattern, false)).toEqual(notes(before[i], false))
      })
      expect(after.map((p) => notes(p, true))).not.toEqual(before.map((p) => notes(p, true)))
      // Bars 4 and 8 are the same bar of the next phrases.
      expect(notes(after[7], true)).toEqual(notes(after[3], true))
    })

    it('never answers with the same hook, and forgets the wishes on Stop', () => {
      const s = sequencer(2)
      feel(s, { emotion: 'optimism' })
      const melody = () => JSON.stringify(patterns(s, 4).flatMap((p) => notes(p, true)))
      const first = melody()
      const heard = [first]
      for (let i = 0; i < 6; i++) {
        s.newHook()
        heard.push(melody())
        expect(heard.at(-1)).not.toBe(heard.at(-2))
      }
      s.reset()
      expect(melody()).toBe(first)
    })
  })

  it('waits for the next phrase before it changes the harmony, and leads there first', () => {
    const s = sequencer()
    const feel = (emotion: 'neutral' | 'melancholy') => s.setParams(makeParams({ mood: makeMood({ emotion }) }))
    const patterns = (bars: number) => run(s, STEPS_PER_BAR * bars).flatMap((f) => f.pattern ?? [])
    feel('neutral')
    const [first] = patterns(1)
    feel('melancholy')
    const rest = patterns(3)
    expect(rest.every((p) => p.tonality.scale === first.tonality.scale)).toBe(true)
    const leading = patterns(4)
    expect(leading[0].harmony).toMatchObject({ from: 'neutral', emotion: 'melancholy' })
    expect(leading.map((p) => p.tonality.scale)).toEqual(['dorian', 'dorian', 'minor', 'minor'])
    const arrived = patterns(4)
    expect(arrived[0].harmony).toMatchObject({ from: null, emotion: 'melancholy' })
    expect(arrived[0].chordDegree).toBe(0)
  })

  it('starts directly in the current mood after a change of preset or key', () => {
    const s = sequencer()
    s.setParams(makeParams({ mood: makeMood({ emotion: 'neutral' }) }))
    run(s, STEPS_PER_BAR)
    s.setParams(makeParams({ mood: makeMood({ emotion: 'despair' }) }))
    s.setTonality({ root: 5, scale: 'minor' })
    const [frame] = run(s, 1)
    expect(frame.pattern?.harmony).toMatchObject({ from: null, emotion: 'despair' })
    expect(frame.pattern?.tonality).toEqual({ root: 5, scale: 'phrygian' })
  })
})
