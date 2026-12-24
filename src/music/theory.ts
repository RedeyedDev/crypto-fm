/** Scales, keys and pitch helpers. Every pitch the composer emits goes through this module. */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

/** Semitone offsets from the root. */
export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  minorPentatonic: [0, 3, 5, 7, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
} as const satisfies Record<string, readonly number[]>

export type ScaleId = keyof typeof SCALES

/** The scales a mood or a vibe can write chords in: seven notes with a stable tonic chord. */
export type ModeId = Exclude<ScaleId, 'locrian' | 'minorPentatonic' | 'majorPentatonic'>

export const SCALE_IDS = Object.keys(SCALES) as ScaleId[]

export const SCALE_LABELS: Record<ScaleId, string> = {
  minor: 'Minor',
  dorian: 'Dorian',
  phrygian: 'Phrygian',
  locrian: 'Locrian',
  harmonicMinor: 'Harmonic minor',
  major: 'Major',
  lydian: 'Lydian',
  mixolydian: 'Mixolydian',
  minorPentatonic: 'Minor pentatonic',
  majorPentatonic: 'Major pentatonic',
}

export interface Tonality {
  /** Pitch class of the tonic, 0 = C … 11 = B. */
  root: number
  scale: ScaleId
}

const mod = (n: number, m: number): number => ((n % m) + m) % m

/** Semitones above the tonic, in order. */
export function scaleTones(scale: ScaleId): readonly number[] {
  return SCALES[scale]
}

export function scaleLength(tonality: Tonality): number {
  return SCALES[tonality.scale].length
}

/**
 * MIDI note of a scale degree.
 * `degree` 0 is the tonic at `tonicMidi`; degrees past the scale length (or below
 * zero) continue into the neighbouring octaves.
 */
export function degreeToMidi(tonality: Tonality, degree: number, tonicMidi: number): number {
  const scale = SCALES[tonality.scale]
  const octave = Math.floor(degree / scale.length)
  return tonicMidi + octave * 12 + scale[mod(degree, scale.length)]
}

/** The tonic pitch closest to `targetMidi` (ties resolve downwards). */
export function tonicNear(tonality: Tonality, targetMidi: number): number {
  const base = targetMidi - mod(targetMidi - tonality.root, 12)
  return targetMidi - base <= 6 ? base : base + 12
}

export function isInScale(midi: number, tonality: Tonality): boolean {
  return (SCALES[tonality.scale] as readonly number[]).includes(mod(midi - tonality.root, 12))
}

/** Snaps any MIDI note to the nearest pitch of the scale (ties resolve downwards). */
export function quantizeToScale(midi: number, tonality: Tonality): number {
  const rounded = Math.round(midi)
  for (let distance = 0; distance <= 6; distance++) {
    if (isInScale(rounded - distance, tonality)) return rounded - distance
    if (isInScale(rounded + distance, tonality)) return rounded + distance
  }
  return rounded
}

/** Scale degrees of a chord stacked in thirds on `rootDegree` (3 notes = triad, 4 = seventh …). */
export function chordDegrees(rootDegree: number, size: number): number[] {
  return Array.from({ length: size }, (_, i) => rootDegree + i * 2)
}

/**
 * Moves `degree` to the nearest chord tone (in any octave) of the triad built on
 * `rootDegree`. Used to land melodies on consonant notes on strong beats.
 */
export function snapToChord(degree: number, rootDegree: number, tonality: Tonality): number {
  const length = scaleLength(tonality)
  const tones = chordDegrees(rootDegree, 3).map((d) => mod(d, length))
  for (let distance = 0; distance < length; distance++) {
    if (tones.includes(mod(degree - distance, length))) return degree - distance
    if (tones.includes(mod(degree + distance, length))) return degree + distance
  }
  return degree
}

/**
 * Whether a note rubs against the triad on `rootDegree`: it lies a semitone above one of
 * its notes, like the fourth over a major chord. Fine in passing, wrong when it is held.
 */
export function rubsAgainstChord(degree: number, rootDegree: number, tonality: Tonality): boolean {
  const pitch = (d: number) => mod(degreeToMidi(tonality, d, 0), 12)
  const triad = chordDegrees(rootDegree, 3).map(pitch)
  const note = pitch(degree)
  return !triad.includes(note) && triad.some((tone) => mod(note - tone, 12) === 1)
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Scientific pitch name, e.g. 57 → "A3". */
export function midiToName(midi: number): string {
  return `${NOTE_NAMES[mod(midi, 12)]}${Math.floor(midi / 12) - 1}`
}

export function tonalityLabel(tonality: Tonality): string {
  return `${NOTE_NAMES[mod(tonality.root, 12)]} ${SCALE_LABELS[tonality.scale]}`
}
