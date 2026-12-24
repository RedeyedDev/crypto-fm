import type { AssetId } from '../market/types'
import type { EmotionId } from './mood/emotions'
import type { PhraseHarmony } from './mood/harmony'
import type { VibeId } from './mood/vibes'
import type { Tonality } from './theory'

/** Mixer channels. Five follow one asset each; `atmos` follows the market as a whole. */
export const INSTRUMENTS = ['perc', 'hats', 'bass', 'lead', 'arp', 'atmos'] as const
export type InstrumentId = (typeof INSTRUMENTS)[number]

export const INSTRUMENT_LABELS: Record<InstrumentId, string> = {
  perc: 'Percussion',
  hats: 'Hi-hats',
  bass: 'Bassline',
  lead: 'Lead',
  arp: 'Arpeggiator',
  atmos: 'Atmosphere',
}

/** Which data drives which channel (`MARKET` = all assets combined). */
export const INSTRUMENT_SOURCES: Record<InstrumentId, AssetId | 'MARKET'> = {
  perc: 'HYPE',
  hats: 'DOGE',
  bass: 'BTC',
  lead: 'ETH',
  arp: 'SOL',
  atmos: 'MARKET',
}

/** The eight market → music routes of the mapping table; each has its own sensitivity. */
export const MAPPINGS = ['bass', 'lead', 'arp', 'perc', 'hats', 'density', 'filterTempo', 'stereoTension'] as const
export type MappingId = (typeof MAPPINGS)[number]
export type Sensitivity = Record<MappingId, number>

/** Sensitivity is a multiplier around neutral: 0 ignores the market, 1 is the preset's intent. */
export const SENSITIVITY_MIN = 0
export const SENSITIVITY_MAX = 2

/** Instrument pattern levels run 0 (sparsest) to 4 (busiest). */
export const LEVELS = 5
export const TENSION_LEVELS = 4

/**
 * What one instrument receives from its data source.
 * `energy` picks how busy the part is, `bias` its direction or contour, and
 * `color` a secondary quality (range, spread, accents). `presence` fades the
 * part out when its source has no fresh data.
 */
export interface InstrumentDrive {
  energy: number // 0..1
  bias: number // -1..1
  color: number // 0..1
  presence: number // 0..1
  /** `energy` quantized with hysteresis, so patterns do not flicker between variants. */
  level: number // 0..LEVELS-1
  /** `bias` quantized with hysteresis: -1 falling, 0 neutral, 1 rising. */
  direction: -1 | 0 | 1
  /** `color` quantized with hysteresis: 0 low, 1 medium, 2 high. */
  colorLevel: 0 | 1 | 2
}

/** What the Mood Engine asks of the composition as a whole. */
export interface MoodParams {
  /** The emotional state of the market. The music gets there at a phrase boundary. */
  emotion: EmotionId
  /** Market Mood after sensitivity, -1 (selling) .. 1 (buying). Moves gradually. */
  mood: number
  /** Market Energy after sensitivity, 0..1. */
  energy: number
  /** `energy` quantized with hysteresis. */
  energyLevel: number // 0..LEVELS-1
  /** A burst of selling (-1) or buying (1) in the last 30 seconds that the mood does not share yet. */
  surge: -1 | 0 | 1
  /** How long-lasting the mood is: the slow window lets the harmony develop. */
  development: 0 | 1 | 2
  /** False keeps the scale chosen by hand; everything else still follows the mood. */
  followMode: boolean
  /** Chosen by the listener, not by the market. */
  vibe: VibeId
}

/** Everything the composer and the audio engine need to know about the market. */
export interface MusicParams {
  bpm: number
  /** Total trading volume → rhythmic density, 0..1. */
  density: number
  /** Market volatility → filter openness and modulation depth, 0..1. */
  filter: number
  /** Magnitude of the buy/sell imbalance → harmonic tension, 0..1. */
  tension: number
  tensionLevel: number // 0..TENSION_LEVELS-1
  /** Signed buy/sell imbalance → stereo placement, -1 (sell, left) .. 1 (buy, right). */
  stereo: number
  drives: Record<InstrumentId, InstrumentDrive>
  /** Null while the Mood Engine is off: every instrument then only follows its own coin. */
  mood: MoodParams | null
}

export type DrumSound = 'kick' | 'clap' | 'snare' | 'percA' | 'percB' | 'hatClosed' | 'hatOpen'

/** General MIDI percussion keys used for drum notes in MIDI export and Web MIDI. */
export const DRUM_MIDI: Record<DrumSound, number> = {
  kick: 36,
  clap: 39,
  snare: 38,
  percA: 37,
  percB: 45,
  hatClosed: 42,
  hatOpen: 46,
}

export const STEPS_PER_BAR = 16
export const BARS_PER_PHRASE = 4
export const PHRASES_PER_SECTION = 4

export interface NoteEvent {
  instrument: InstrumentId
  /** Sixteenth-note position within the bar, 0..15. */
  step: number
  midi: number
  /** Set for drum hits; `midi` then holds the General MIDI percussion key. */
  drum?: DrumSound
  velocity: number // 0..1
  /** Length in sixteenth notes (may be fractional or span several bars). */
  length: number
  /** Number of evenly spaced re-triggers inside the step (hi-hat rolls). */
  ratchet?: number
}

export interface BarPattern {
  /** Bars since playback started. */
  bar: number
  phrase: number
  barInPhrase: number
  /** Scale degree of the chord root in this bar. */
  chordDegree: number
  /** The key and mode the bar is written in. */
  tonality: Tonality
  /** The plan of the whole phrase while the Mood Engine is on. */
  harmony: PhraseHarmony | null
  events: NoteEvent[]
  /** Pitches of pad notes that started in an earlier bar and ring through this one. */
  held: number[]
}
