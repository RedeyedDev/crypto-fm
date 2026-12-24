import type { ScaleId } from '../theory'
import type { EmotionId } from './emotions'

/**
 * How a genre feels in each emotional state. Rhythm, sounds and tempo range stay
 * those of the preset; the profile only decides about harmony and how far the
 * shared expression below may go.
 */
export interface MoodProfile {
  /** How strongly the genre shows emotion in register, melody and tone, 0..1. */
  expression: number
  /**
   * Parallel modes on the tonic of the station. Neighbours differ by one or two notes,
   * so a change always finds chords that belong to both.
   */
  modes: Record<EmotionId, ScaleId>
  /**
   * Chord roots per bar: one loop of four bars, from simple to developed. It starts on the
   * tonic and ends on a chord that pulls back to it. The slow window decides how far it develops.
   */
  progressions: Record<EmotionId, readonly (readonly number[])[]>
}

export const DEVELOPMENT_LEVELS = 3

/** The musical character of a state, shared by all genres. */
export interface EmotionExpression {
  /**
   * Chord as scale steps above its root, most important note first: the triad, then the
   * colours that dense harmony adds. Colours that clash on a degree are skipped there.
   */
  voicing: readonly number[]
  /** The triad and one colour in close position for the arpeggiator. */
  arpeggio: readonly number[]
  /** Notes the bass may use besides the stable ones of the preset. */
  bass: readonly number[]
  /** -1 = phrases fall, 1 = phrases rise. */
  contour: number
  /** Sizes of melodic steps, in scale steps. Repeated entries are more likely. */
  steps: readonly number[]
  /** Shift of the melody in scale steps. */
  register: number
  /** Factors for the melodic range and the length of its notes. */
  span: number
  sustain: number
  /** Loudness of the tonal instruments, and how much the strong beats stand out. */
  dynamics: number
  contrast: number
  /** Whether hi-hats may open: closed ones keep dark states dry. */
  openHats: boolean
}

export const EXPRESSION: Record<EmotionId, EmotionExpression> = {
  // Bare minor chords of the darkest mode; narrow, short, hard-accented lines low down.
  despair: {
    voicing: [0, 9, 4, 8, 6],
    arpeggio: [0, 2, 4, 6],
    bass: [0, 7],
    contour: -0.6,
    steps: [1, 1, 1, 1, 3],
    register: -5,
    span: 0.7,
    sustain: 0.8,
    dynamics: 0.95,
    contrast: 0.3,
    openHats: false,
  },
  // Minor sevenths and long, sinking phrases.
  melancholy: {
    voicing: [0, 9, 4, 6, 8],
    arpeggio: [0, 2, 4, 6],
    bass: [0, 4],
    contour: -1,
    steps: [1, 1, 1, 2],
    register: -2,
    span: 0.9,
    sustain: 1.6,
    dynamics: 0.82,
    contrast: 0.08,
    openHats: false,
  },
  // Added ninths, cool and open. The motif keeps repeating.
  neutral: {
    voicing: [0, 9, 4, 8, 6],
    arpeggio: [0, 2, 4, 6],
    bass: [0],
    contour: 0,
    steps: [1, 1, 2, 2],
    register: 0,
    span: 0.8,
    sustain: 1,
    dynamics: 0.9,
    contrast: 0.12,
    openHats: true,
  },
  // Added ninths and rising phrases.
  optimism: {
    voicing: [0, 9, 4, 8, 6],
    arpeggio: [0, 2, 4, 8],
    bass: [4],
    contour: 0.8,
    steps: [1, 1, 2, 2],
    register: 2,
    span: 1.1,
    sustain: 1.2,
    dynamics: 0.95,
    contrast: 0.12,
    openHats: true,
  },
  // Major sevenths, ninths and wide leaps high up.
  euphoria: {
    voicing: [0, 9, 4, 6, 8],
    arpeggio: [0, 2, 4, 8],
    bass: [4, 7],
    contour: 0.9,
    steps: [1, 2, 2, 3, 4],
    register: 5,
    span: 1.4,
    sustain: 1.3,
    dynamics: 1,
    contrast: 0.15,
    openHats: true,
  },
}
