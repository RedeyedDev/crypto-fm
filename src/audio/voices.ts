import * as Tone from 'tone'
import type { PercVoiceSpec, SynthVoiceSpec } from '../music/presets/types'
import { midiToFrequency } from '../music/theory'

/** One playable sound. Times are absolute audio-context seconds. */
export interface Voice {
  readonly output: Tone.ToneAudioNode
  trigger(midi: number, velocity: number, time: number, duration: number): void
  /** Cuts a ringing sound short (closed hi-hat choking the open one). */
  choke?(time: number): void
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

/** Pitched voice for bass, lead, arpeggio and pads. */
export function createSynthVoice(spec: SynthVoiceSpec): Voice {
  const { envelope, filter } = spec
  const tail: Tone.ToneAudioNode[] = []
  let synth: Tone.PolySynth<Tone.MonoSynth> | Tone.PolySynth<Tone.FMSynth> | Tone.MonoSynth | Tone.FMSynth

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
    synth =
      spec.polyphony > 1
        ? new Tone.PolySynth({ voice: Tone.MonoSynth, maxPolyphony: spec.polyphony, options })
        : new Tone.MonoSynth(options)
  }

  if (spec.distortion) tail.push(createDrive(spec.distortion))
  tail.push(new Tone.Volume(spec.volume))
  return chain([synth, ...tail], (midi, velocity, time, duration) => {
    synth.triggerAttackRelease(midiToFrequency(midi), duration, time, velocity)
  })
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

export function createPercVoice(source: Tone.Noise, spec: PercVoiceSpec): Voice {
  return spec.kind === 'membrane' ? createMembraneVoice(spec) : createNoiseVoice(source, spec, 'bandpass')
}
