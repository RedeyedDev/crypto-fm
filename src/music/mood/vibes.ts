import type { StepGrid } from '../presets/types'
import type { ModeId } from '../theory'
import type { InstrumentId } from '../types'

/**
 * How catchy or how strange the composition is. The genre decides about sounds and
 * drums, the market about the mood, and the listener about the vibe: chord loops,
 * the shape of the melody and the role of the bass.
 */
export const VIBE_IDS = ['pop', 'underground', 'soul', 'epic', 'weird'] as const
export type VibeId = (typeof VIBE_IDS)[number]

export const DEFAULT_VIBE: VibeId = 'pop'

/**
 * - `anchor`: root, fifth and octave of the chord.
 * - `riff`: the same with minor sevenths, as a figure of its own.
 * - `walk`: chord notes, and the last one of a bar steps towards the next chord.
 * - `octaves`: pulses between the root and its octave.
 * - `free`: everything the genre knows, whatever the momentum.
 */
export type BassRole = 'anchor' | 'riff' | 'walk' | 'octaves' | 'free'

export interface VibeMelody {
  /** `hook`: one bar that repeats. `call`: one bar, then a bar of silence. `free`: two new bars in every phrase. */
  form: 'hook' | 'call' | 'free'
  /** Most notes in two bars. */
  maxNotes: number
  /** Likelihood of a note on each sixteenth, instead of the one of the genre. */
  stepWeights: StepGrid | null
  /** Shift in scale steps. */
  register: number
  /** Factors for the range and the length of the notes. */
  span: number
  sustain: number
  /** Notes on the beat come a sixteenth late. */
  late: boolean
  /** Shift in scale steps for each bar of the phrase. */
  climb: readonly [number, number, number, number]
}

export interface Vibe {
  label: string
  /** What the listener gets, in one line. */
  line: string
  /**
   * Chord loops per mode, from simple to developed, by the same rules as those of the
   * genres. Null keeps the loops of the genre.
   */
  loops: Record<ModeId, readonly (readonly number[])[]> | null
  /** Chord and arpeggio instead of those of the emotional state (`EXPRESSION`). */
  voicing: readonly number[] | null
  arpeggio: readonly number[] | null
  /** Colours added to every chord, or taken away. The triad always stays. */
  richness: number
  /** Shift of the pattern level: how busy an instrument is compared with the genre. */
  levels: Partial<Record<InstrumentId, number>>
  /** Factor for the loudness of an instrument. */
  balance: Partial<Record<InstrumentId, number>>
  melody: VibeMelody
  bass: BassRole
}

const HOOK: VibeMelody = {
  form: 'hook',
  maxNotes: Infinity,
  stepWeights: null,
  register: 0,
  span: 1,
  sustain: 1,
  late: false,
  climb: [0, 0, 0, 0],
}

export const VIBES: Record<VibeId, Vibe> = {
  pop: {
    label: 'Pop',
    line: 'Four chords and a hook that sticks',
    loops: null,
    voicing: null,
    arpeggio: null,
    richness: 0,
    levels: {},
    balance: {},
    melody: HOOK,
    bass: 'anchor',
  },
  // The bass is the tune. Everything else leaves room for it.
  underground: {
    label: 'Underground',
    line: 'Two chords, a bass riff and a lot of space',
    loops: {
      phrygian: [[0, 0, 0, 1], [0, 0, 1, 1], [0, 0, 6, 1]],
      harmonicMinor: [[0, 0, 0, 4], [0, 0, 3, 3], [0, 0, 3, 4]],
      minor: [[0, 0, 0, 6], [0, 0, 3, 3], [0, 0, 3, 6]],
      dorian: [[0, 0, 0, 3], [0, 0, 3, 3], [0, 0, 1, 3]],
      mixolydian: [[0, 0, 0, 6], [0, 0, 6, 6], [0, 0, 3, 6]],
      major: [[0, 0, 0, 3], [0, 0, 3, 3], [0, 0, 1, 3]],
      lydian: [[0, 0, 0, 1], [0, 0, 1, 1], [0, 0, 6, 1]],
    },
    voicing: null,
    arpeggio: null,
    richness: 0,
    levels: { bass: 1, arp: -1 },
    balance: { bass: 1.1, lead: 0.8, arp: 0.85 },
    melody: { ...HOOK, form: 'call', maxNotes: 3, register: -4, span: 0.7, sustain: 0.8 },
    bass: 'riff',
  },
  // Sevenths and ninths everywhere, moving in fourths and fifths.
  soul: {
    label: 'Soul',
    line: 'Jazzy chords, a lazy melody and a walking bass',
    loops: {
      phrygian: [[0, 3, 6, 2], [0, 6, 5, 1], [0, 3, 1, 6]],
      harmonicMinor: [[0, 5, 3, 4], [0, 3, 0, 4], [0, 3, 5, 4]],
      minor: [[0, 5, 3, 4], [0, 3, 6, 2], [0, 2, 5, 4]],
      dorian: [[0, 3, 1, 4], [0, 1, 2, 3], [0, 2, 1, 3]],
      mixolydian: [[0, 1, 3, 6], [0, 4, 1, 3], [0, 5, 1, 4]],
      major: [[0, 2, 1, 4], [0, 5, 1, 4], [0, 3, 2, 5]],
      lydian: [[0, 6, 2, 5], [0, 5, 1, 4], [0, 2, 5, 1]],
    },
    voicing: [0, 9, 4, 6, 8],
    arpeggio: [0, 2, 4, 6],
    richness: 1,
    levels: {},
    balance: { lead: 0.95 },
    melody: { ...HOOK, register: -2, sustain: 1.4, late: true },
    bass: 'walk',
  },
  // Plain chords sound bigger than rich ones. The melody climbs to the end of the phrase.
  epic: {
    label: 'Epic',
    line: 'Big plain chords and long notes that climb',
    loops: {
      phrygian: [[0, 0, 5, 6], [0, 0, 1, 6], [0, 5, 1, 6]],
      harmonicMinor: [[0, 5, 5, 4], [0, 5, 3, 4], [0, 3, 5, 4]],
      minor: [[0, 5, 6, 6], [0, 3, 5, 6], [0, 5, 2, 6]],
      dorian: [[0, 0, 2, 6], [0, 6, 2, 3], [0, 4, 2, 3]],
      mixolydian: [[0, 3, 6, 6], [0, 6, 3, 3], [0, 4, 6, 3]],
      major: [[0, 0, 3, 4], [0, 4, 5, 3], [0, 3, 5, 4]],
      lydian: [[0, 0, 1, 2], [0, 1, 5, 4], [0, 1, 2, 4]],
    },
    voicing: null,
    arpeggio: null,
    richness: -1,
    levels: { arp: 1 },
    balance: { atmos: 1.15, lead: 1.05 },
    melody: {
      ...HOOK,
      maxNotes: 4,
      stepWeights: [1, 0, 0, 0.4, 0.3, 0, 0.7, 0, 0.9, 0, 0, 0.4, 0.5, 0, 0.3, 0],
      sustain: 3,
      climb: [0, 1, 2, 4],
    },
    bass: 'octaves',
  },
  // Stacked fourths, neither minor nor major, in turns nobody expects.
  weird: {
    label: 'Weird',
    line: 'Odd turns, chords without thirds, a melody that wanders off',
    loops: {
      phrygian: [[0, 1, 0, 6], [0, 6, 1, 2], [0, 2, 1, 5]],
      harmonicMinor: [[0, 5, 4, 3], [0, 4, 3, 5], [0, 4, 5, 3]],
      minor: [[0, 6, 0, 4], [0, 4, 2, 3], [0, 2, 6, 4]],
      dorian: [[0, 1, 0, 6], [0, 4, 1, 6], [0, 6, 1, 2]],
      mixolydian: [[0, 6, 4, 1], [0, 1, 4, 6], [0, 4, 3, 1]],
      major: [[0, 1, 2, 1], [0, 2, 3, 1], [0, 4, 1, 2]],
      lydian: [[0, 6, 1, 5], [0, 2, 1, 6], [0, 4, 6, 1]],
    },
    voicing: [0, 3, 6, 8, 4],
    arpeggio: [0, 3, 4, 6],
    richness: 0,
    levels: {},
    balance: {},
    melody: { ...HOOK, form: 'free', span: 1.2 },
    bass: 'free',
  },
}
