import * as Tone from 'tone'
import { filterCutoff } from '../music/derive'
import { moodTone, plainTone } from '../music/mood/tone'
import type { PresetDefinition } from '../music/presets/types'
import type { Tonality } from '../music/theory'
import { INSTRUMENTS } from '../music/types'
import type { InstrumentId, MusicParams } from '../music/types'
import { DEFAULT_MASTER_VOLUME, LIMITER_THRESHOLD_DB, channelGains, defaultMix, faderToGain, panPosition, softClip } from './mixer'
import type { MixState } from './mixer'
import { InstrumentRack } from './rack'
import { Sequencer } from './sequencer'
import type { StepFrame } from './sequencer'
import type { AudioEngine, ScheduledFrame } from './types'

const FADE_IN_SEC = 0.08
const FADE_OUT_SEC = 0.3
/** Time a replaced rack keeps ringing before it is disposed. */
const TAIL_SEC = 6
const SPECTRUM_BINS = 2048

interface ChannelStrip {
  input: Tone.Gain
  panner: Tone.Panner
  /** Fader, mute and solo. */
  fader: Tone.Gain
  /** Fades the channel when its market data goes stale. Post-fader, feeds bus and sends. */
  output: Tone.Gain
  meter: Tone.Meter
}

interface Graph {
  strips: Record<InstrumentId, ChannelStrip>
  effectReturn: Tone.Gain
  /** Ducked by the kick. */
  duck: Tone.Gain
  filter: Tone.Filter
  filterLfo: Tone.LFO
  /** Opens on play and closes on stop. */
  gate: Tone.Gain
  master: Tone.Gain
  spectrum: Tone.Analyser
  waveform: Tone.Analyser
  recorder: Tone.Recorder | null
}

interface EngineSettings {
  preset: PresetDefinition
  tonality: Tonality
  params: MusicParams
}

/**
 * Tone.js implementation of the audio engine.
 *
 *   voices → pan → fader → presence ─┬→ duck → market filter ─┐
 *                                    ├→ (drums, direct) ──────┼→ gate → glue → limiter → soft clip ─┬→ master → out
 *                                    └→ reverb / delay sends ─┘                                     └→ recorder, meters
 *
 * The recorder sits before the master volume, so turning the volume down while
 * recording does not make the recording quieter.
 */
export class ToneEngine implements AudioEngine {
  private graph: Graph | null = null
  private rack: InstrumentRack | null = null
  private readonly sequencer: Sequencer
  private preset: PresetDefinition
  private tonality: Tonality
  private params: MusicParams
  private mix: MixState = defaultMix()
  private masterVolume = DEFAULT_MASTER_VOLUME
  private bpm: number
  /** A preset waiting for the next bar line, with its sounds already built. */
  private pending: { preset: PresetDefinition; tonality: Tonality; rack: InstrumentRack } | null = null
  private isPlaying = false
  private stopping: Promise<void> | null = null
  private readonly scheduleListeners = new Set<(scheduled: ScheduledFrame) => void>()
  private readonly stepListeners = new Set<(frame: StepFrame) => void>()

  constructor(settings: EngineSettings) {
    this.preset = settings.preset
    this.tonality = settings.tonality
    this.params = settings.params
    this.bpm = settings.params.bpm
    this.sequencer = new Sequencer({ ...settings, seed: 1 })
  }

  get playing(): boolean {
    return this.isPlaying
  }

  get canRecord(): boolean {
    return Tone.Recorder.supported
  }

  get binHz(): number {
    return this.graph ? Tone.getContext().sampleRate / 2 / SPECTRUM_BINS : 0
  }

  async play(seed: number): Promise<void> {
    if (this.isPlaying) return
    await this.stopping
    if (!this.graph) Tone.setContext(new Tone.Context({ latencyHint: 'balanced', lookAhead: 0.12 }))
    await Tone.start()
    if (this.isPlaying) return
    this.graph ??= this.buildGraph()
    this.isPlaying = true

    this.bpm = this.params.bpm
    this.sequencer.reset()
    this.sequencer.setSeed(seed)
    this.rack = this.buildRack(this.preset)
    const { gate } = this.graph
    const transport = Tone.getTransport()
    transport.bpm.cancelScheduledValues(0)
    transport.bpm.value = this.bpm
    transport.position = 0
    gate.gain.cancelScheduledValues(0)
    gate.gain.value = 0
    gate.gain.linearRampTo(1, FADE_IN_SEC, Tone.now())
    this.applyContinuous(Tone.now(), 0.05, 0)
    transport.start('+0.05')
  }

  stop(): Promise<void> {
    if (!this.isPlaying || !this.graph) return this.stopping ?? Promise.resolve()
    this.isPlaying = false
    Tone.getTransport().stop()
    this.graph.gate.gain.linearRampTo(0, FADE_OUT_SEC, Tone.immediate())
    const retired = [this.rack, this.pending?.rack]
    if (this.pending) {
      this.preset = this.pending.preset
      this.tonality = this.pending.tonality
      this.sequencer.setPreset(this.preset)
      this.sequencer.setTonality(this.tonality)
    }
    this.rack = null
    this.pending = null
    this.stopping = new Promise((resolve) => {
      setTimeout(() => {
        for (const rack of retired) rack?.dispose()
        this.stopping = null
        resolve()
      }, FADE_OUT_SEC * 1000 + 60)
    })
    return this.stopping
  }

  setParams(params: MusicParams): void {
    this.params = params
    this.sequencer.setParams(params)
  }

  setPreset(preset: PresetDefinition, tonality: Tonality): void {
    if (this.isPlaying) {
      // Build the sounds now, swap them in on the next downbeat.
      this.pending?.rack.dispose()
      this.pending = { preset, tonality, rack: this.buildRack(preset) }
      return
    }
    this.preset = preset
    this.tonality = tonality
    this.sequencer.setPreset(preset)
    this.sequencer.setTonality(tonality)
  }

  setTonality(tonality: Tonality): void {
    if (this.pending) {
      this.pending.tonality = tonality
      return
    }
    this.tonality = tonality
    this.sequencer.setTonality(tonality)
  }

  newHook(): void {
    this.sequencer.newHook()
  }

  setMix(mix: MixState): void {
    this.mix = mix
    if (!this.graph) return
    const gains = channelGains(mix)
    for (const id of INSTRUMENTS) this.graph.strips[id].fader.gain.linearRampTo(gains[id], 0.03, Tone.immediate())
  }

  setMasterVolume(position: number): void {
    this.masterVolume = position
    this.graph?.master.gain.linearRampTo(faderToGain(position), 0.05, Tone.immediate())
  }

  onSchedule(listener: (scheduled: ScheduledFrame) => void): () => void {
    this.scheduleListeners.add(listener)
    return () => this.scheduleListeners.delete(listener)
  }

  onStep(listener: (frame: StepFrame) => void): () => void {
    this.stepListeners.add(listener)
    return () => this.stepListeners.delete(listener)
  }

  async startRecording(): Promise<void> {
    if (!this.graph?.recorder) throw new Error('Audio recording is not available')
    await this.graph.recorder.start()
  }

  async stopRecording(): Promise<Blob> {
    if (!this.graph?.recorder) throw new Error('Audio recording is not available')
    return this.graph.recorder.stop()
  }

  async decode(blob: Blob): Promise<{ channels: Float32Array[]; sampleRate: number }> {
    const buffer = await Tone.getContext().decodeAudioData(await blob.arrayBuffer())
    return {
      channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)),
      sampleRate: buffer.sampleRate,
    }
  }

  readSpectrum(): Float32Array | null {
    return (this.graph?.spectrum.getValue() as Float32Array | undefined) ?? null
  }

  readWaveform(): Float32Array | null {
    return (this.graph?.waveform.getValue() as Float32Array | undefined) ?? null
  }

  readLevel(id: InstrumentId): number {
    const value = this.graph?.strips[id].meter.getValue()
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }

  // -------------------------------------------------------------------------

  /** Transport callback: runs once per sixteenth, slightly ahead of the sound. */
  private readonly tick = (time: number): void => {
    if (!this.isPlaying || !this.graph) return
    if (this.pending && this.sequencer.position.step === 0) this.applyPending(time)

    const frame = this.sequencer.advance()
    // Until a pending preset takes over, the old one keeps its own tempo.
    if (!this.pending && Math.abs(frame.bpm - this.bpm) > 0.005) {
      this.bpm = frame.bpm
      Tone.getTransport().bpm.setValueAtTime(this.bpm, time)
    }
    const stepSec = 15 / this.bpm
    const { swing } = this.preset
    const soundTime = time + (frame.step % 2 === 1 ? swing * stepSec : 0)

    if (frame.step % 4 === 0) {
      this.rack?.setStepDuration(stepSec, time)
      this.applyContinuous(time, stepSec * 4, frame.absStep)
    }
    this.rack?.modulate(frame.step, stepSec, time)
    for (const event of frame.events) {
      this.rack?.trigger(event, soundTime, stepSec)
      if (event.drum === 'kick') this.duck(soundTime, stepSec)
    }

    const delayMs = Math.max(0, (time - Tone.immediate()) * 1000)
    for (const listener of this.scheduleListeners) listener({ frame, time, stepSec, swing, delayMs })
    Tone.getDraw().schedule(() => {
      if (this.isPlaying) for (const listener of this.stepListeners) listener(frame)
    }, soundTime)
  }

  private applyPending(time: number): void {
    if (!this.pending) return
    const { preset, tonality, rack } = this.pending
    const old = this.rack
    this.pending = null
    this.preset = preset
    this.tonality = tonality
    this.rack = rack
    this.sequencer.setPreset(preset)
    this.sequencer.setTonality(tonality)
    if (old) {
      old.fadeOut(time, 0.15)
      setTimeout(() => old.dispose(), TAIL_SEC * 1000)
    }
  }

  /** Glides every continuous parameter towards the latest market state. */
  private applyContinuous(time: number, rampSec: number, absStep: number): void {
    if (!this.graph) return
    const { strips, filter, filterLfo } = this.graph
    const { params } = this
    const tone = params.mood ? moodTone(this.preset, params.mood) : plainTone(params.filter)
    filter.frequency.exponentialRampTo(filterCutoff(this.preset, params.filter), rampSec, time)
    filter.Q.linearRampTo(tone.resonance, rampSec, time)
    // Volatile markets also deepen the slow sweep around the cutoff.
    filterLfo.amplitude.linearRampTo(tone.sweep, rampSec, time)
    this.rack?.setTone(tone, rampSec, time)
    for (const id of INSTRUMENTS) {
      strips[id].panner.pan.linearRampTo(panPosition(id, params.stereo, absStep), rampSec, time)
      strips[id].output.gain.linearRampTo(params.drives[id].presence, rampSec, time)
    }
  }

  /** Sidechain effect: the tonal instruments make room for the kick. */
  private duck(time: number, stepSec: number): void {
    if (!this.graph || channelGains(this.mix).perc === 0) return
    const { gain } = this.graph.duck
    gain.linearRampTo(1 - this.preset.sound.fx.ducking, 0.012, time)
    gain.linearRampTo(1, stepSec * 2.6, time + 0.03)
  }

  private buildRack(preset: PresetDefinition): InstrumentRack {
    if (!this.graph) throw new Error('Audio graph is not ready')
    const { strips, effectReturn } = this.graph
    const pick = (key: 'input' | 'output') =>
      Object.fromEntries(INSTRUMENTS.map((id) => [id, strips[id][key]])) as Record<InstrumentId, Tone.Gain>
    const connections = { inputs: pick('input'), outputs: pick('output'), effectReturn }
    return new InstrumentRack(preset.sound, connections, 15 / this.params.bpm)
  }

  /** Created on first play: browsers only allow audio after a user gesture. */
  private buildGraph(): Graph {
    const gains = channelGains(this.mix)

    const master = new Tone.Gain(faderToGain(this.masterVolume)).toDestination()
    const clip = new Tone.WaveShaper(softClip, 4096)
    const limiter = new Tone.Limiter(LIMITER_THRESHOLD_DB)
    const glue = new Tone.Compressor({ threshold: -16, ratio: 2, attack: 0.02, release: 0.2, knee: 10 })
    const gate = new Tone.Gain(0)
    gate.chain(glue, limiter, clip, master)

    const spectrum = new Tone.Analyser({ type: 'fft', size: SPECTRUM_BINS, smoothing: 0.75 })
    const waveform = new Tone.Analyser({ type: 'waveform', size: 1024 })
    clip.fan(spectrum, waveform)
    let recorder: Tone.Recorder | null = null
    if (Tone.Recorder.supported) {
      recorder = new Tone.Recorder()
      clip.connect(recorder)
    }

    const filter = new Tone.Filter({ type: 'lowpass', frequency: 1000, Q: 0.9, rolloff: -12 }).connect(gate)
    const filterLfo = new Tone.LFO({ frequency: 0.07, min: -1000, max: 1000, amplitude: 0.2 }).start()
    filterLfo.connect(filter.detune)
    const duck = new Tone.Gain(1).connect(filter)
    const effectReturn = new Tone.Gain(0.8).connect(gate)

    const strips = {} as Record<InstrumentId, ChannelStrip>
    for (const id of INSTRUMENTS) {
      const input = new Tone.Gain(1)
      const panner = new Tone.Panner({ pan: panPosition(id, 0, 0), channelCount: 2 })
      const fader = new Tone.Gain(gains[id])
      const output = new Tone.Gain(this.params.drives[id].presence)
      const meter = new Tone.Meter({ normalRange: true, smoothing: 0.8 })
      input.chain(panner, fader, output)
      output.connect(id === 'perc' || id === 'hats' ? gate : duck)
      output.connect(meter)
      strips[id] = { input, panner, fader, output, meter }
    }

    Tone.getTransport().scheduleRepeat(this.tick, '16n', 0)
    return { strips, effectReturn, duck, filter, filterLfo, gate, master, spectrum, waveform, recorder }
  }
}
