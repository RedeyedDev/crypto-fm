import * as Tone from 'tone'
import { createRng } from '../lib/rng'
import type { MoodTone } from '../music/mood/tone'
import type { SoundSpec } from '../music/presets/types'
import { INSTRUMENTS } from '../music/types'
import type { DrumSound, InstrumentId, NoteEvent } from '../music/types'
import { createClapVoice, createMembraneVoice, createNoiseVoice, createPercVoice, createSnareVoice, createSynthVoice } from './voices'
import type { Voice } from './voices'

type PitchedId = Exclude<InstrumentId, 'perc' | 'hats'>

/** The channel every drum belongs to. */
const DRUM_CHANNEL: Record<DrumSound, 'perc' | 'hats'> = {
  kick: 'perc',
  clap: 'perc',
  snare: 'perc',
  percA: 'perc',
  percB: 'perc',
  hatClosed: 'hats',
  hatOpen: 'hats',
}

/** Treble above this frequency follows the mood. */
const SHELF_HZ = 1_800

/** Nodes a rack plugs into. They belong to the engine and outlive any preset. */
export interface RackConnections {
  /** Channel strip inputs. */
  inputs: Record<InstrumentId, Tone.Gain>
  /** Post-fader channel outputs, tapped for the effect sends. */
  outputs: Record<InstrumentId, Tone.Gain>
  /** Where the effect returns go. */
  effectReturn: Tone.Gain
}

/** Decaying stereo noise whose high end dies first, like a real room. */
function createImpulse(decaySec: number): Tone.ToneAudioBuffer {
  const context = Tone.getContext()
  const length = Math.ceil(decaySec * context.sampleRate)
  const buffer = context.createBuffer(2, length, context.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const rng = createRng(channel + 1)
    const data = buffer.getChannelData(channel)
    let low = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      const smoothing = 0.75 * Math.pow(1 - t, 2) + 0.04
      low += (rng.next() * 2 - 1 - low) * smoothing
      // -60 dB at the end of the tail, with a short ramp to avoid a click at the start.
      data[i] = low * Math.pow(10, -3 * t) * Math.min(1, i / 200)
    }
  }
  return new Tone.ToneAudioBuffer(buffer)
}

/**
 * All sounds and effects of one preset. Loading a preset builds a new rack; the
 * previous one is faded out and disposed, so tails are never cut abruptly.
 */
export class InstrumentRack {
  private readonly noise = new Tone.Noise('white')
  /** A genre has a clap or a snare, not both. */
  private readonly drums: Partial<Record<DrumSound, Voice>>
  private readonly pitched: Record<PitchedId, Voice>
  private readonly buses: Record<InstrumentId, Tone.Gain>
  private readonly sends: Tone.Gain[] = []
  private readonly reverbSends: { gain: Tone.Gain; amount: number }[] = []
  private readonly shelves: Tone.Filter[] = []
  private readonly damping: Tone.Filter
  private space = 1
  private fading = false
  private readonly effects: Tone.ToneAudioNode[]
  private readonly delay: Tone.PingPongDelay
  private readonly delaySteps: number
  private delayTime = 0
  /** Last trigger time per sound; monophonic voices need strictly increasing times. */
  private readonly lastTime = new Map<string, number>()

  constructor(sound: SoundSpec, connections: RackConnections, stepSec: number) {
    const { drums, fx } = sound
    this.drums = {
      kick: createMembraneVoice(drums.kick),
      ...(drums.clap && { clap: createClapVoice(this.noise, drums.clap) }),
      ...(drums.snare && { snare: createSnareVoice(this.noise, drums.snare) }),
      percA: createPercVoice(this.noise, drums.percA),
      percB: createPercVoice(this.noise, drums.percB),
      hatClosed: createNoiseVoice(this.noise, drums.hatClosed, 'highpass'),
      hatOpen: createNoiseVoice(this.noise, drums.hatOpen, 'highpass'),
    }
    this.pitched = {
      bass: createSynthVoice(sound.bass),
      lead: createSynthVoice(sound.lead),
      arp: createSynthVoice(sound.arp),
      atmos: createSynthVoice(sound.atmos),
    }

    this.buses = Object.fromEntries(INSTRUMENTS.map((id) => [id, new Tone.Gain(1)])) as Record<InstrumentId, Tone.Gain>
    for (const id of INSTRUMENTS) this.buses[id].connect(connections.inputs[id])
    for (const [sound, voice] of Object.entries(this.drums) as [DrumSound, Voice][]) {
      voice.output.connect(this.buses[DRUM_CHANNEL[sound]])
    }
    for (const key of ['bass', 'lead', 'arp', 'atmos'] as const) {
      const shelf = new Tone.Filter({ type: 'highshelf', frequency: SHELF_HZ, gain: 0 })
      this.pitched[key].output.chain(shelf, this.buses[key])
      this.shelves.push(shelf)
    }

    // Shared effects. The low cut keeps kick and bass energy out of the reverb and delay.
    const lowCut = new Tone.Filter({ type: 'highpass', frequency: 220, rolloff: -12 })
    const reverb = new Tone.Convolver({ url: createImpulse(fx.reverbDecay), normalize: true })
    this.delaySteps = fx.delaySteps
    this.delayTime = this.delaySteps * stepSec
    this.delay = new Tone.PingPongDelay({
      delayTime: this.delayTime,
      maxDelay: 2,
      feedback: Math.min(0.6, fx.delayFeedback),
      wet: 1,
    })
    const delayInput = new Tone.Filter({ type: 'highpass', frequency: 300, rolloff: -12 })
    this.damping = new Tone.Filter({ type: 'lowpass', frequency: 20_000, Q: 0.5, rolloff: -12 })
    lowCut.chain(reverb, this.damping, connections.effectReturn)
    delayInput.chain(this.delay, connections.effectReturn)
    this.effects = [lowCut, reverb, this.damping, delayInput, this.delay]

    const reverbAmount: Record<InstrumentId, number> = {
      perc: drums.percReverb,
      hats: drums.hatReverb,
      bass: sound.bass.reverb,
      lead: sound.lead.reverb,
      arp: sound.arp.reverb,
      atmos: sound.atmos.reverb,
    }
    const delayAmount: Record<InstrumentId, number> = {
      perc: 0,
      hats: drums.hatDelay,
      bass: sound.bass.delay,
      lead: sound.lead.delay,
      arp: sound.arp.delay,
      atmos: sound.atmos.delay,
    }
    for (const id of INSTRUMENTS) {
      const gain = this.addSend(connections.outputs[id], lowCut, reverbAmount[id])
      if (gain) this.reverbSends.push({ gain, amount: reverbAmount[id] })
      this.addSend(connections.outputs[id], delayInput, delayAmount[id])
    }
    this.noise.start()
  }

  trigger(event: NoteEvent, time: number, stepSec: number): void {
    const duration = Math.max(0.03, event.length * stepSec)
    if (event.drum) {
      const voice = this.drums[event.drum]
      if (!voice) return
      const hits = event.ratchet ?? 1
      for (let i = 0; i < hits; i++) {
        this.play(event.drum, voice, event, time + (i * stepSec) / hits, duration)
      }
      if (event.drum === 'hatClosed') this.drums.hatOpen?.choke?.(time)
      return
    }
    const id = event.instrument as PitchedId
    // Chord notes share one start time, so only single-voice parts need the monotonic guard.
    this.pitched[id].trigger(event.midi, event.velocity, time, duration)
  }

  /** Moves the filters that are tied to the beat. Runs on every sixteenth. */
  modulate(step: number, stepSec: number, time: number): void {
    for (const voice of Object.values(this.pitched)) voice.modulate?.(step, stepSec, time)
  }

  /** Glides timbre and room towards the mood. Notes and tails that are sounding move along. */
  setTone(tone: MoodTone, rampSec: number, time: number): void {
    if (this.fading) return
    for (const shelf of this.shelves) shelf.gain.linearRampTo(tone.trebleDb, rampSec, time)
    this.damping.frequency.exponentialRampTo(tone.dampingHz, rampSec, time)
    if (Math.abs(tone.space - this.space) < 0.002) return
    this.space = tone.space
    for (const { gain, amount } of this.reverbSends) gain.gain.linearRampTo(Math.min(1, amount * tone.space), rampSec, time)
  }

  /** Keeps the echoes in time while the tempo drifts. */
  setStepDuration(stepSec: number, time: number): void {
    const target = Math.min(1.9, this.delaySteps * stepSec)
    if (Math.abs(target - this.delayTime) < 0.0005) return
    this.delayTime = target
    this.delay.delayTime.linearRampTo(target, 0.4, time)
  }

  /** Fades the instruments out from `time`; echoes and reverb ring on until `dispose`. */
  fadeOut(time: number, fadeSec: number): void {
    this.fading = true
    for (const id of INSTRUMENTS) this.buses[id].gain.linearRampTo(0, fadeSec, time)
    // The channel outputs now carry the next rack: stop feeding this rack's effects.
    for (const send of this.sends) send.gain.linearRampTo(0, fadeSec, time)
  }

  dispose(): void {
    for (const voice of [...Object.values(this.drums), ...Object.values(this.pitched)]) voice.dispose()
    for (const node of [...Object.values(this.buses), ...this.shelves, ...this.sends, ...this.effects, this.noise]) node.dispose()
  }

  private play(key: string, voice: Voice, event: NoteEvent, time: number, duration: number): void {
    const previous = this.lastTime.get(key) ?? -1
    const safeTime = Math.max(time, previous + 0.002)
    this.lastTime.set(key, safeTime)
    voice.trigger(event.midi, event.velocity, safeTime, duration)
  }

  private addSend(from: Tone.Gain, to: Tone.ToneAudioNode, amount: number): Tone.Gain | null {
    if (amount <= 0) return null
    const send = new Tone.Gain(amount)
    from.connect(send)
    send.connect(to)
    this.sends.push(send)
    return send
  }
}
