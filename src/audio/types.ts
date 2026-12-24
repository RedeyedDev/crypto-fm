import type { PresetDefinition } from '../music/presets/types'
import type { Tonality } from '../music/theory'
import type { InstrumentId, MusicParams } from '../music/types'
import type { MixState } from './mixer'
import type { StepFrame } from './sequencer'

/** A step on its way to the speakers, announced slightly before it sounds. */
export interface ScheduledFrame {
  frame: StepFrame
  /** Audio-context time (seconds) of the step, before swing. */
  time: number
  /** Duration of a sixteenth note in seconds at the current tempo. */
  stepSec: number
  /** Delay of odd steps as a fraction of a sixteenth. */
  swing: number
  /** Milliseconds from now until the step sounds. */
  delayMs: number
}

/** What the rest of the app needs from an audio engine. Tests use a silent stand-in. */
export interface AudioEngine {
  readonly playing: boolean
  /** Must be called from a user gesture the first time (browser autoplay rules). */
  play(seed: number): Promise<void>
  /** Fades out, then resolves once the output is silent. */
  stop(): Promise<void>
  setParams(params: MusicParams): void
  /** While playing, the change takes effect at the next bar line. */
  setPreset(preset: PresetDefinition, tonality: Tonality): void
  setTonality(tonality: Tonality): void
  /** Replaces the melody at the next bar line. */
  newHook(): void
  setMix(mix: MixState): void
  setMasterVolume(position: number): void
  /** Called ahead of time from the audio scheduler, for recording and MIDI output. */
  onSchedule(listener: (scheduled: ScheduledFrame) => void): () => void
  /** Called in step with the sound, for the display. */
  onStep(listener: (frame: StepFrame) => void): () => void
  readonly canRecord: boolean
  startRecording(): Promise<void>
  stopRecording(): Promise<Blob>
  decode(blob: Blob): Promise<{ channels: Float32Array[]; sampleRate: number }>
  /** Spectrum in dB per bin, or null while the engine has not been started. */
  readSpectrum(): Float32Array | null
  readWaveform(): Float32Array | null
  readLevel(id: InstrumentId): number
  /** Frequency covered by one spectrum bin, in Hz. */
  readonly binHz: number
}
