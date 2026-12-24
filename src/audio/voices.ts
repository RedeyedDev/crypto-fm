import * as Tone from 'tone'
import type { PercVoiceSpec, SnareSpec, SynthVoiceSpec } from '../music/presets/types'
import { midiToFrequency } from '../music/theory'

/** One playable sound. Times are absolute audio-context seconds. */
export interface Voice {
  readonly output: Tone.ToneAudioNode
  trigger(midi: number, velocity: number, time: number, duration: number): void
  /** Cuts a ringing sound short (closed hi-hat choking the open one). */
  choke?(time: number): void
  /** Called on every sixteenth, for movements in time with the track. */
  modulate?(step: number, stepSec: number, time: number): void
  dispose(): void
}

/** Connects nodes in series and returns a voice that owns all of them. */
function chain(nodes: Tone.ToneAudioNode[], trigger: Voice['trigger'], choke?: Voice['choke']): Voice {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1])
  return {
    output: nodes[nodes.length - 1],
    trigger,
    choke,
    dispose: () => nodes.forEach((node) => node.dispose()),
  }
}

/** Saturation that keeps full scale at full scale (Tone.Distortion gets much quieter with drive). */
function createDrive(amount: number): Tone.WaveShaper {
  const drive = 1 + amount * 8
  const shaper = new Tone.WaveShaper((x) => Math.tanh(drive * x) / Math.tanh(drive), 2048)
  shaper.oversample = '2x'
  return shaper
}

/** Below this frequency a voice with a `sub` leaves the room to it. */
const SUB_SPLIT_HZ = 95
/** Share of a wobble in which the filter opens; it takes longer to close. */
const WOBBLE_RISE = 0.4

/** Pitched voice for bass, lead, arpeggio and pads. */
export function createSynthVoice(spec: SynthVoiceSpec): Voice {
  const { envelope, filter } = spec
  const tail: Tone.ToneAudioNode[] = []
  let synth: Tone.PolySynth<Tone.MonoSynth> | Tone.PolySynth<Tone.FMSynth> | Tone.MonoSynth | Tone.FMSynth
  let modulate: Voice['modulate']

  if (spec.fm) {
    const options = {
      harmonicity: spec.fm.harmonicity,
      modulationIndex: spec.fm.modulationIndex,
      oscillator: { type: 'sine' as const },
      modulation: { type: 'sine' as const },
      envelope,
      // The modulator fades faster than the carrier: a bright strike with a pure tail.
      modulationEnvelope: { ...envelope, decay: envelope.decay * 0.6 },
    }
    synth =
      spec.polyphony > 1
        ? new Tone.PolySynth({ voice: Tone.FMSynth, maxPolyphony: spec.polyphony, options })
        : new Tone.FMSynth(options)
    tail.push(new Tone.Filter({ type: 'lowpass', frequency: filter.frequency, Q: filter.Q, rolloff: -12 }))
  } else {
    const fat = spec.oscillator.startsWith('fat')
    const options = {
      portamento: spec.portamento ?? 0,
      oscillator: (fat
        ? { type: spec.oscillator, spread: spec.spread ?? 20, count: 3 }
        : { type: spec.oscillator }) as Tone.MonoSynthOptions['oscillator'],
      envelope,
      filter: { type: 'lowpass' as const, Q: filter.Q, rolloff: -24 as const },
      filterEnvelope: {
        attack: Math.max(0.002, envelope.attack * 0.8),
        decay: filter.envDecay,
        sustain: 0.25,
        release: envelope.release,
        baseFrequency: filter.frequency,
        octaves: filter.envOctaves,
      },
    }
    if (spec.polyphony > 1) {
      synth = new Tone.PolySynth({ voice: Tone.MonoSynth, maxPolyphony: spec.polyphony, options })
    } else {
      const mono = new Tone.MonoSynth(options)
      if (spec.wobble) modulate = createWobble(mono.filter, spec.wobble)
      synth = mono
    }
  }

  if (spec.distortion) tail.push(createDrive(spec.distortion))
  if (spec.sub !== undefined) tail.push(new Tone.Filter({ type: 'highpass', frequency: SUB_SPLIT_HZ, Q: 0.7, rolloff: -12 }))
  const volume = new Tone.Volume(spec.volume)
  const voice = chain([synth, ...tail, volume], (midi, velocity, time, duration) => {
    synth.triggerAttackRelease(midiToFrequency(midi), duration, time, velocity)
  })
  if (spec.sub === undefined) return { ...voice, modulate }

  const sub = new Tone.Synth({ oscillator: { type: 'sine' }, envelope, portamento: spec.portamento ?? 0, volume: spec.sub })
  sub.connect(volume)
  return {
    ...voice,
    modulate,
    trigger: (midi, velocity, time, duration) => {
      voice.trigger(midi, velocity, time, duration)
      sub.triggerAttackRelease(midiToFrequency(midi), duration, time, velocity)
    },
    dispose: () => {
      voice.dispose()
      sub.dispose()
    },
  }
}

/** Every movement is scheduled on the sixteenth it starts on, so the filter stays on the beat while the tempo drifts. */
function createWobble({ detune }: Tone.Filter, { cycles, octaves }: NonNullable<SynthVoiceSpec['wobble']>): Voice['modulate'] {
  const lengths = new Map<number, number>()
  let start = 0
  for (const cycle of cycles) {
    lengths.set(start, cycle)
    start += cycle
  }
  return (step, stepSec, time) => {
    const length = lengths.get(step)
    if (length === undefined) return
    detune.linearRampTo(octaves * 1200, length * stepSec * WOBBLE_RISE, time)
    detune.linearRampToValueAtTime(0, time + length * stepSec)
  }
}

export interface MembraneSpec {
  frequency: number
  pitchDecay: number
  octaves: number
  decay: number
  volume: number
  distortion?: number
}

/** Tuned drum: a sine with a fast downward pitch sweep. */
export function createMembraneVoice(spec: MembraneSpec): Voice {
  const synth = new Tone.MembraneSynth({
    pitchDecay: spec.pitchDecay,
    octaves: spec.octaves,
    oscillator: { type: 'sine' },
    envelope: { attack: 0.001, decay: spec.decay, sustain: 0, release: 0.05 },
  })
  const nodes: Tone.ToneAudioNode[] = [synth]
  if (spec.distortion) nodes.push(createDrive(spec.distortion))
  nodes.push(new Tone.Volume(spec.volume))
  return chain(nodes, (_midi, velocity, time) => {
    synth.triggerAttackRelease(spec.frequency, spec.decay, time, velocity)
  })
}

export interface NoiseSpec {
  frequency: number
  decay: number
  volume: number
}

/** Filtered noise burst. All noise voices of a rack share one running noise source. */
export function createNoiseVoice(source: Tone.Noise, spec: NoiseSpec, type: 'highpass' | 'bandpass'): Voice {
  const filter = new Tone.Filter({ type, frequency: spec.frequency, Q: type === 'bandpass' ? 1.2 : 0.7, rolloff: -24 })
  const envelope = new Tone.AmplitudeEnvelope({ attack: 0.001, decay: spec.decay, sustain: 0, release: 0.02 })
  source.connect(filter)
  return chain(
    [filter, envelope, new Tone.Volume(spec.volume)],
    (_midi, velocity, time) => envelope.triggerAttack(time, velocity),
    (time) => envelope.triggerRelease(time),
  )
}

/** Clap: three very short bursts followed by a longer tail. */
export function createClapVoice(source: Tone.Noise, spec: NoiseSpec): Voice {
  const filter = new Tone.Filter({ type: 'bandpass', frequency: spec.frequency, Q: 1.4, rolloff: -12 })
  const burst = new Tone.AmplitudeEnvelope({ attack: 0.001, decay: 0.009, sustain: 0, release: 0.01 })
  const tail = new Tone.AmplitudeEnvelope({ attack: 0.001, decay: spec.decay, sustain: 0, release: 0.02 })
  const volume = new Tone.Volume(spec.volume)
  source.connect(filter)
  filter.fan(burst, tail)
  burst.connect(volume)
  tail.connect(volume)
  return {
    output: volume,
    trigger: (_midi, velocity, time) => {
      for (const offset of [0, 0.011, 0.022]) burst.triggerAttack(time + offset, velocity)
      tail.triggerAttack(time + 0.03, velocity * 0.7)
    },
    dispose: () => [filter, burst, tail, volume].forEach((node) => node.dispose()),
  }
}

/** Snare: the clap has only noise, this one also has a drum under it. */
export function createSnareVoice(source: Tone.Noise, spec: SnareSpec): Voice {
  const body = new Tone.MembraneSynth({
    pitchDecay: 0.012,
    octaves: 2,
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.001, decay: spec.bodyDecay, sustain: 0, release: 0.02 },
  })
  const filter = new Tone.Filter({ type: 'highpass', frequency: spec.noise.frequency, Q: 0.7, rolloff: -12 })
  const wires = new Tone.AmplitudeEnvelope({ attack: 0.001, decay: spec.noise.decay, sustain: 0, release: 0.02 })
  const level = new Tone.Volume(spec.noise.volume)
  const mix = spec.distortion ? createDrive(spec.distortion) : new Tone.Gain(1)
  const volume = new Tone.Volume(spec.volume)
  source.chain(filter, wires, level, mix, volume)
  body.connect(mix)
  return {
    output: volume,
    trigger: (_midi, velocity, time) => {
      body.triggerAttackRelease(spec.frequency, spec.bodyDecay, time, velocity)
      wires.triggerAttack(time, velocity)
    },
    dispose: () => [body, filter, wires, level, mix, volume].forEach((node) => node.dispose()),
  }
}

export function createPercVoice(source: Tone.Noise, spec: PercVoiceSpec): Voice {
  return spec.kind === 'membrane' ? createMembraneVoice(spec) : createNoiseVoice(source, spec, 'bandpass')
}
