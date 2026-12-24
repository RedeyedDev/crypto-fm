import { describe, expect, it } from 'vitest'
import {
  SCALES,
  SCALE_IDS,
  chordDegrees,
  degreeToMidi,
  isInScale,
  midiToFrequency,
  midiToName,
  quantizeToScale,
  rubsAgainstChord,
  snapToChord,
  tonicNear,
} from './theory'
import type { Tonality } from './theory'

const A_MINOR: Tonality = { root: 9, scale: 'minor' }

describe('scale quantization', () => {
  it('leaves scale notes untouched', () => {
    // A natural minor: A B C D E F G
    for (const midi of [57, 59, 60, 62, 64, 65, 67, 69]) {
      expect(quantizeToScale(midi, A_MINOR)).toBe(midi)
    }
  })

  it('moves chromatic notes to the nearest scale note, preferring the lower one on a tie', () => {
    expect(quantizeToScale(58, A_MINOR)).toBe(57) // A# → A (tie with B)
    expect(quantizeToScale(61, A_MINOR)).toBe(60) // C# → C (tie with D)
    expect(quantizeToScale(66, A_MINOR)).toBe(65) // F# → F (tie with G)
    expect(quantizeToScale(68, A_MINOR)).toBe(67) // G# → G (tie with A)
    expect(quantizeToScale(63, A_MINOR)).toBe(62) // D# → D (tie with E)
  })

  it('always lands in the scale, at most one semitone away, for every key and scale', () => {
    for (const scale of SCALE_IDS) {
      for (let root = 0; root < 12; root++) {
        const tonality: Tonality = { root, scale }
        for (let midi = 0; midi <= 127; midi++) {
          const q = quantizeToScale(midi, tonality)
          expect(isInScale(q, tonality)).toBe(true)
          expect(Math.abs(q - midi)).toBeLessThanOrEqual(1)
        }
      }
    }
  })

  it('rounds fractional pitches before snapping', () => {
    expect(quantizeToScale(59.6, A_MINOR)).toBe(60)
    expect(quantizeToScale(60.4, A_MINOR)).toBe(60)
  })

  it('is idempotent', () => {
    const tonality: Tonality = { root: 6, scale: 'harmonicMinor' }
    for (let midi = 30; midi < 90; midi++) {
      const once = quantizeToScale(midi, tonality)
      expect(quantizeToScale(once, tonality)).toBe(once)
    }
  })
})

describe('scale degrees', () => {
  it('maps degrees to pitches and continues across octaves in both directions', () => {
    expect(degreeToMidi(A_MINOR, 0, 57)).toBe(57) // A3
    expect(degreeToMidi(A_MINOR, 2, 57)).toBe(60) // C4
    expect(degreeToMidi(A_MINOR, 4, 57)).toBe(64) // E4
    expect(degreeToMidi(A_MINOR, 7, 57)).toBe(69) // A4
    expect(degreeToMidi(A_MINOR, 9, 57)).toBe(72) // C5
    expect(degreeToMidi(A_MINOR, -1, 57)).toBe(55) // G3
    expect(degreeToMidi(A_MINOR, -7, 57)).toBe(45) // A2
  })

  it('only ever produces scale notes, including for five-note scales', () => {
    for (const scale of SCALE_IDS) {
      const tonality: Tonality = { root: 4, scale }
      for (let degree = -20; degree <= 20; degree++) {
        expect(isInScale(degreeToMidi(tonality, degree, 52), tonality)).toBe(true)
      }
    }
    expect(SCALES.minorPentatonic).toHaveLength(5)
  })

  it('finds the tonic nearest to a target register', () => {
    expect(tonicNear(A_MINOR, 35)).toBe(33) // A1
    expect(tonicNear({ root: 4, scale: 'minor' }, 35)).toBe(40) // E2
    expect(tonicNear({ root: 0, scale: 'dorian' }, 60)).toBe(60)
    for (let root = 0; root < 12; root++) {
      const tonic = tonicNear({ root, scale: 'major' }, 35)
      expect(tonic % 12).toBe(root)
      expect(Math.abs(tonic - 35)).toBeLessThanOrEqual(6)
    }
  })

  it('stacks chords in thirds and snaps melodies onto chord tones', () => {
    expect(chordDegrees(0, 3)).toEqual([0, 2, 4])
    expect(chordDegrees(5, 4)).toEqual([5, 7, 9, 11])
    // Over the tonic triad (degrees 0, 2, 4): 1 → 0, 3 → 2, 5 → 4, 6 → 7.
    expect(snapToChord(1, 0, A_MINOR)).toBe(0)
    expect(snapToChord(3, 0, A_MINOR)).toBe(2)
    expect(snapToChord(5, 0, A_MINOR)).toBe(4)
    expect(snapToChord(6, 0, A_MINOR)).toBe(7)
    expect(snapToChord(4, 0, A_MINOR)).toBe(4)
  })

  it('knows which notes rub against a chord', () => {
    const rubbing = (root: number) => [0, 1, 2, 3, 4, 5, 6].filter((degree) => rubsAgainstChord(degree, root, A_MINOR))
    // Over A minor only F, a semitone above E. Over F major only B♭ would, which is not in the scale.
    expect(rubbing(0)).toEqual([5])
    expect(rubbing(5)).toEqual([])
    // Over G major C, a semitone above B.
    expect(rubbing(6)).toEqual([2])
  })

  it('names and tunes notes', () => {
    expect(midiToName(69)).toBe('A4')
    expect(midiToName(36)).toBe('C2')
    expect(midiToFrequency(69)).toBe(440)
    expect(midiToFrequency(57)).toBeCloseTo(220, 10)
  })
})
