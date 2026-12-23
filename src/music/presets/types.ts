import type { MoodProfile } from '../mood/profiles'
import type { Tonality } from '../theory'
import type { Sensitivity } from '../types'

/**
 * A preset is pure data: rhythmic vocabulary, harmony, mapping sensitivity and a
 * description of its sounds. The composer reads the pattern specs, the audio
 * engine reads `sound`; neither depends on the other.
 */

export type PresetId = 'minimalTechno' | 'deepHouse' | 'ambient' | 'darkTechno' | 'cyberpunk'

/** A 16-step grid of velocities (0 = rest). */
export type StepGrid = readonly number[]

export interface DrumPatternSpec {
  /** Foundation kick pattern, always played. */
  kick: StepGrid
  /** Extra syncopated kicks; higher weights unlock at lower percussion energy. */
  kickGhost: StepGrid
  /** Backbeat (clap or snare) and the percussion level from which it plays. */
  clap: StepGrid
  clapFromLevel: number
  /** Euclidean pulse count of the auxiliary percussion, from low to high energy. */
  percPulses: readonly [number, number]
  /** What happens in the last bar of each 4-bar phrase. */
  fill: 'roll' | 'sparse' | 'none'
  /** Drop the kick for the last beat before a new 16-bar section. */
  sectionBreak: boolean
}

export interface HatPatternSpec {
  /** Closed-hat grids, one per level (sparsest first). */
  grids: readonly StepGrid[]
  /** Open-hat grid, switched on by the hat drive's color. */
  open: StepGrid
  /** Allow 32nd-note rolls at phrase ends. */
  rolls: boolean
}

export interface BassPatternSpec {
  /** Onset steps, one list per level (sparsest first). */
  rhythms: readonly (readonly number[])[]
  /** Note length in sixteenths. */
  length: number
  /** Scale degrees above the chord root, ordered from stable to adventurous. */
  intervals: readonly number[]
  /** Hold each note until the next one (glides when the voice has portamento). */
  legato: boolean
}

export interface LeadPatternSpec {
  /** Notes per two-bar motif, from low to high energy. */
  notes: readonly [number, number]
  /** Relative likelihood of a note starting on each sixteenth. */
  stepWeights: StepGrid
  /** Note length range in sixteenths. */
  length: readonly [number, number]
  /** Melodic span in scale steps, from low to high color. */
  range: readonly [number, number]
  /** MIDI pitch the melody is centred on. */
  register: number
  /** Chord notes stacked under each melody note (0 = single line). */
  harmony: number
}

export interface ArpPatternSpec {
  /** Gate grids (1 = note), one per level. */
  gates: readonly StepGrid[]
  /** Octave span, from low to high color. */
  octaves: readonly [number, number]
  length: number
  register: number
}

export interface AtmosPatternSpec {
  /** `pad` sustains chords across bars; `stab` plays short dub-style chord hits. */
  style: 'pad' | 'stab'
  /** Stab onsets, most important first. Ignored by pads. */
  steps: readonly number[]
  /** Stab length in sixteenths. Ignored by pads. */
  length: number
  register: number
}

// ---------------------------------------------------------------------------
// Sound description (consumed only by the audio engine)
// ---------------------------------------------------------------------------

export type OscillatorShape =
  | 'sine'
  | 'triangle'
  | 'sawtooth'
  | 'square'
  | 'fatsawtooth'
  | 'fatsquare'
  | 'fattriangle'

export interface EnvelopeSpec {
  attack: number
  decay: number
  sustain: number
  release: number
}

export interface SynthVoiceSpec {
  oscillator: OscillatorShape
  /** Detune spread in cents for the "fat" oscillator shapes. */
  spread?: number
  envelope: EnvelopeSpec
  /** Low-pass filter opened by its own envelope by `envOctaves` above `frequency`. */
  filter: { frequency: number; Q: number; envOctaves: number; envDecay: number }
  /** Replaces the subtractive voice with a two-operator FM voice (bells, metal). */
  fm?: { harmonicity: number; modulationIndex: number }
  /** Glide time in seconds between overlapping notes. */
  portamento?: number
  /** Voices available for chords; 1 = monophonic. */
  polyphony: number
  /** Waveshaper drive, 0..1. */
  distortion?: number
  /** Level in dB. */
  volume: number
  /** Send levels, 0..1. */
  reverb: number
  delay: number
}

export type PercVoiceSpec =
  | { kind: 'membrane'; frequency: number; pitchDecay: number; octaves: number; decay: number; volume: number }
  | { kind: 'noise'; frequency: number; decay: number; volume: number }

export interface DrumKitSpec {
  kick: { frequency: number; pitchDecay: number; octaves: number; decay: number; volume: number; distortion?: number }
  clap: { frequency: number; decay: number; volume: number }
  percA: PercVoiceSpec
  percB: PercVoiceSpec
  hatClosed: { frequency: number; decay: number; volume: number }
  hatOpen: { frequency: number; decay: number; volume: number }
  /** Send levels for the percussion and hi-hat channels. */
  percReverb: number
  hatReverb: number
  hatDelay: number
}

export interface FxSpec {
  reverbDecay: number
  /** Delay time in sixteenths (3 = dotted eighth). */
  delaySteps: number
  delayFeedback: number
  /** Cutoff range of the market-driven filter on the tonal bus, in Hz. */
  filterRange: readonly [number, number]
  /** How far the kick ducks the tonal instruments, 0..1. */
  ducking: number
}

export interface SoundSpec {
  drums: DrumKitSpec
  bass: SynthVoiceSpec
  lead: SynthVoiceSpec
  arp: SynthVoiceSpec
  atmos: SynthVoiceSpec
  fx: FxSpec
}

export interface PresetDefinition {
  id: PresetId
  name: string
  bpmRange: readonly [number, number]
  /** Key and scale selected when the preset is loaded. */
  tonality: Tonality
  /** Delay of every second sixteenth, as a fraction of a sixteenth. */
  swing: number
  /** Mapping sensitivity loaded into the controls with the preset. */
  sensitivity: Sensitivity
  /** Chord root degrees for a 4-bar phrase, ordered from relaxed to tense. */
  progressions: readonly (readonly number[])[]
  /** How the genre expresses the emotional states of the market. */
  mood: MoodProfile
  drums: DrumPatternSpec
  hats: HatPatternSpec
  bass: BassPatternSpec
  lead: LeadPatternSpec
  arp: ArpPatternSpec
  atmos: AtmosPatternSpec
  sound: SoundSpec
}

/** Repeats a one-beat (4-step) figure across the bar. */
export function beats(figure: readonly [number, number, number, number]): number[] {
  return [...figure, ...figure, ...figure, ...figure]
}
