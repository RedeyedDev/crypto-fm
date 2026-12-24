import type { MixState } from '../audio/mixer'
import { Sequencer } from '../audio/sequencer'
import type { StepFrame } from '../audio/sequencer'
import type { AudioEngine, ScheduledFrame } from '../audio/types'
import { idleParams } from '../music/mapper'
import { getPreset } from '../music/presets'
import type { PresetDefinition } from '../music/presets/types'
import type { Tonality } from '../music/theory'
import type { MusicParams } from '../music/types'

/** A silent engine around the real sequencer. Tests move time forward with `advance`. */
export class FakeEngine implements AudioEngine {
  playing = false
  canRecord = true
  binHz = 0
  seed: number | null = null
  params: MusicParams
  preset: PresetDefinition = getPreset('minimalTechno')
  tonality: Tonality = this.preset.tonality
  mix: MixState | null = null
  masterVolume: number | null = null
  capturing = false
  failNextPlay: Error | null = null
  private readonly sequencer: Sequencer
  private readonly schedule = new Set<(s: ScheduledFrame) => void>()
  private readonly steps = new Set<(f: StepFrame) => void>()

  constructor() {
    this.params = idleParams(this.preset)
    this.sequencer = new Sequencer({ preset: this.preset, tonality: this.tonality, params: this.params, seed: 1 })
  }

  play(seed: number): Promise<void> {
    if (this.failNextPlay) {
      const error = this.failNextPlay
      this.failNextPlay = null
      return Promise.reject(error)
    }
    this.seed = seed
    this.sequencer.reset()
    this.sequencer.setSeed(seed)
    this.playing = true
    return Promise.resolve()
  }
  stop(): Promise<void> {
    this.playing = false
    return Promise.resolve()
  }
  setParams(params: MusicParams): void {
    this.params = params
    this.sequencer.setParams(params)
  }
  setPreset(preset: PresetDefinition, tonality: Tonality): void {
    this.preset = preset
    this.sequencer.setPreset(preset)
    this.setTonality(tonality)
  }
  setTonality(tonality: Tonality): void {
    this.tonality = tonality
    this.sequencer.setTonality(tonality)
  }
  newHook(): void {
    this.sequencer.newHook()
  }
  setMix(mix: MixState): void {
    this.mix = mix
  }
  setMasterVolume(position: number): void {
    this.masterVolume = position
  }
  onSchedule(listener: (s: ScheduledFrame) => void): () => void {
    this.schedule.add(listener)
    return () => this.schedule.delete(listener)
  }
  onStep(listener: (f: StepFrame) => void): () => void {
    this.steps.add(listener)
    return () => this.steps.delete(listener)
  }
  startRecording(): Promise<void> {
    this.capturing = true
    return Promise.resolve()
  }
  stopRecording(): Promise<Blob> {
    this.capturing = false
    return Promise.resolve(new Blob(['audio'], { type: 'audio/webm;codecs=opus' }))
  }
  decode(): Promise<{ channels: Float32Array[]; sampleRate: number }> {
    return Promise.resolve({ channels: [new Float32Array(4)], sampleRate: 48_000 })
  }
  readSpectrum(): null {
    return null
  }
  readWaveform(): null {
    return null
  }
  readLevel(): number {
    return 0
  }

  /** Plays `count` sixteenths. Does nothing while stopped, like a real transport. */
  advance(count: number): StepFrame[] {
    const frames: StepFrame[] = []
    for (let i = 0; i < count && this.playing; i++) {
      const frame = this.sequencer.advance()
      frames.push(frame)
      const scheduled = { frame, time: 0, stepSec: 15 / frame.bpm, swing: this.preset.swing, delayMs: 0 }
      this.schedule.forEach((listener) => listener(scheduled))
      this.steps.forEach((listener) => listener(frame))
    }
    return frames
  }
}
