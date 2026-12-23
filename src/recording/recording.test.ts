import { describe, expect, it } from 'vitest'
import { Sequencer } from '../audio/sequencer'
import type { ScheduledFrame } from '../audio/types'
import { getPreset } from '../music/presets'
import { INSTRUMENTS } from '../music/types'
import { isInScale } from '../music/theory'
import { makeMood, makeParams } from '../test/fixtures'
import { encodeMidi, encodeVarLen } from './midiFile'
import { MidiTake, PPQ, TICKS_PER_STEP } from './midiTake'
import { TakeRecorder, audioExtension } from './takeRecorder'
import { encodeWav } from './wav'

interface ParsedTrack {
  name: string
  notes: { tick: number; duration: number; midi: number; velocity: number; channel: number }[]
  tempos: { tick: number; bpm: number }[]
  programs: number[]
  /** Notes started without a matching end. */
  hanging: number
}

/** An independent reader, so the writer is not tested against itself. */
function parseMidi(bytes: Uint8Array): { format: number; ppq: number; tracks: ParsedTrack[] } {
  let p = 0
  const u8 = () => bytes[p++]
  const u16 = () => (u8() << 8) | u8()
  const u32 = () => ((u8() << 24) | (u8() << 16) | (u8() << 8) | u8()) >>> 0
  const str = (n: number) => String.fromCharCode(...bytes.slice(p, (p += n)))
  const varLen = () => {
    let v = 0
    for (;;) {
      const b = u8()
      v = (v << 7) | (b & 0x7f)
      if (b < 0x80) return v
    }
  }
  expect(str(4)).toBe('MThd')
  expect(u32()).toBe(6)
  const format = u16()
  const count = u16()
  const ppq = u16()
  const tracks: ParsedTrack[] = []
  for (let t = 0; t < count; t++) {
    expect(str(4)).toBe('MTrk')
    const end = u32() + p
    const track: ParsedTrack = { name: '', notes: [], tempos: [], programs: [], hanging: 0 }
    const open = new Map<number, ParsedTrack['notes'][number]>()
    let tick = 0
    let ended = false
    while (p < end) {
      tick += varLen()
      const status = u8()
      if (status === 0xff) {
        const type = u8()
        const length = varLen()
        if (type === 0x03) track.name = str(length)
        else if (type === 0x51) track.tempos.push({ tick, bpm: 60_000_000 / ((u8() << 16) | (u8() << 8) | u8()) })
        else p += length
        if (type === 0x2f) ended = true
      } else if (status >> 4 === 0xc) {
        track.programs.push(u8())
      } else {
        const midi = u8()
        const velocity = u8()
        const channel = status & 0xf
        if (status >> 4 === 9) {
          expect(open.has(midi)).toBe(false)
          open.set(midi, { tick, duration: 0, midi, velocity, channel })
        } else {
          expect(status >> 4).toBe(8)
          const note = open.get(midi)
          if (!note) throw new Error('note-off without note-on')
          note.duration = tick - note.tick
          track.notes.push(note)
          open.delete(midi)
        }
      }
    }
    expect(p).toBe(end)
    expect(ended).toBe(true)
    track.hanging = open.size
    tracks.push(track)
  }
  expect(p).toBe(bytes.length)
  return { format, ppq, tracks }
}

function scheduled(steps: number, presetId: 'minimalTechno' | 'darkTechno' = 'minimalTechno', bpm = 124): ScheduledFrame[] {
  const preset = getPreset(presetId)
  const params = makeParams({ bpm, density: 1, allDrives: { level: 4, energy: 1, colorLevel: 2 } })
  const sequencer = new Sequencer({ preset, tonality: preset.tonality, params, seed: 3 })
  return Array.from({ length: steps }, () => {
    const frame = sequencer.advance()
    return { frame, time: 0, stepSec: 15 / frame.bpm, swing: preset.swing, delayMs: 0 }
  })
}

describe('MIDI file writer', () => {
  it('encodes variable-length quantities as in the MIDI specification', () => {
    expect(encodeVarLen(0)).toEqual([0x00])
    expect(encodeVarLen(0x7f)).toEqual([0x7f])
    expect(encodeVarLen(0x80)).toEqual([0x81, 0x00])
    expect(encodeVarLen(0x3fff)).toEqual([0xff, 0x7f])
    expect(encodeVarLen(0x4000)).toEqual([0x81, 0x80, 0x00])
    expect(encodeVarLen(0x0fffffff)).toEqual([0xff, 0xff, 0xff, 0x7f])
  })

  it('shortens overlapping notes of the same pitch instead of leaving them hanging', () => {
    const notes = [
      { tick: 0, duration: 400, midi: 60, velocity: 1 },
      { tick: 240, duration: 100, midi: 60, velocity: 0.5 },
      { tick: 100, duration: 400, midi: 64, velocity: 1 },
    ]
    const song = parseMidi(encodeMidi({ name: 'x', ppq: 480, tempos: [], tracks: [{ name: 't', channel: 2, notes }] }))
    const track = song.tracks[1]
    expect(track.hanging).toBe(0)
    expect(track.notes.filter((n) => n.midi === 60).map((n) => [n.tick, n.duration])).toEqual([
      [0, 240],
      [240, 100],
    ])
    expect(track.notes.find((n) => n.midi === 64)?.duration).toBe(400)
  })
})

describe('MIDI export', () => {
  it('keeps every instrument on its own named track', () => {
    const take = new MidiTake()
    const frames = scheduled(64)
    frames.forEach((f) => take.add(f))
    const song = parseMidi(take.encode('session'))
    expect(song.format).toBe(1)
    expect(song.ppq).toBe(PPQ)
    expect(song.tracks.map((t) => t.name)).toEqual([
      'session',
      'Percussion (HYPE)',
      'Hi-hats (DOGE)',
      'Bassline (BTC)',
      'Lead (ETH)',
      'Arpeggiator (SOL)',
      'Atmosphere (MARKET)',
    ])
    INSTRUMENTS.forEach((id, i) => {
      const composed = frames.flatMap((f) => f.frame.events).filter((e) => e.instrument === id)
      const track = song.tracks[i + 1]
      expect(track.notes.length, id).toBe(composed.reduce((n, e) => n + (e.ratchet ?? 1), 0))
      expect(track.notes.length, id).toBeGreaterThan(0)
      expect(track.hanging).toBe(0)
      const drums = id === 'perc' || id === 'hats'
      expect(track.notes.every((n) => (n.channel === 9) === drums)).toBe(true)
      expect(track.programs).toHaveLength(drums ? 0 : 1)
    })
    // Pitched tracks do not share channels, so a DAW can split them.
    const channels = song.tracks.slice(3).map((t) => t.notes[0].channel)
    expect(new Set(channels).size).toBe(4)
  })

  it('places notes on the grid with the swing of the preset', () => {
    const take = new MidiTake()
    const frames = scheduled(32)
    frames.forEach((f) => take.add(f))
    const [, perc, hats] = parseMidi(take.encode('x')).tracks
    expect(perc.notes.filter((n) => n.midi === 36 && n.tick % PPQ === 0)).toHaveLength(8)
    const swing = Math.round(getPreset('minimalTechno').swing * TICKS_PER_STEP)
    for (const note of hats.notes) {
      const step = Math.floor(note.tick / TICKS_PER_STEP)
      expect(note.tick - step * TICKS_PER_STEP).toBe(step % 2 === 1 ? swing : 0)
    }
  })

  it('starts at tick zero wherever the take began and closes notes at its end', () => {
    const take = new MidiTake()
    const frames = scheduled(96, 'darkTechno').slice(32)
    frames.forEach((f) => take.add(f))
    const end = frames.length * TICKS_PER_STEP
    const song = parseMidi(take.encode('x'))
    const notes = song.tracks.flatMap((t) => t.notes)
    expect(Math.min(...notes.map((n) => n.tick))).toBe(0)
    // Overlap trimming never lengthens, so nothing may ring past the last step.
    expect(Math.max(...notes.map((n) => n.tick + n.duration))).toBeLessThanOrEqual(end + 1)
  })

  it('writes the tempo map, including changes during the take', () => {
    const take = new MidiTake()
    scheduled(16, 'minimalTechno', 124).forEach((f) => take.add(f))
    scheduled(32, 'minimalTechno', 126)
      .slice(16)
      .forEach((f) => take.add(f))
    const { tempos } = parseMidi(take.encode('x')).tracks[0]
    expect(tempos.map((t) => [t.tick, Math.round(t.bpm * 10) / 10])).toEqual([
      [0, 124],
      [16 * TICKS_PER_STEP, 126],
    ])
  })
})

describe('mood in the MIDI export', () => {
  it('writes the changing harmony into the file exactly as it was played', () => {
    const preset = getPreset('deepHouse')
    const sequencer = new Sequencer({ preset, tonality: preset.tonality, params: makeParams(), seed: 3 })
    const take = new MidiTake()
    const bars: { scale: string; notes: number[] }[] = []
    for (const emotion of ['neutral', 'melancholy', 'melancholy'] as const) {
      sequencer.setParams(makeParams({ density: 1, mood: makeMood({ emotion }) }))
      for (let i = 0; i < 64; i++) {
        const frame = sequencer.advance()
        if (frame.pattern) {
          const tonal = frame.pattern.events.filter((e) => !e.drum)
          bars.push({ scale: frame.pattern.tonality.scale, notes: tonal.map((e) => e.midi).sort((a, b) => a - b) })
          expect(tonal.every((e) => isInScale(e.midi, frame.pattern!.tonality))).toBe(true)
        }
        take.add({ frame, time: 0, stepSec: 15 / frame.bpm, swing: 0, delayMs: 0 })
      }
    }
    const scales = [...Array(6).fill('dorian'), ...Array(6).fill('minor')]
    expect(bars.map((bar) => bar.scale)).toEqual(scales)
    const barTicks = 16 * TICKS_PER_STEP
    const written = parseMidi(take.encode('mood')).tracks.slice(3).flatMap((t) => t.notes)
    bars.forEach((bar, i) => {
      const notes = written.filter((n) => Math.floor(n.tick / barTicks) === i).map((n) => n.midi)
      expect(notes.sort((a, b) => a - b)).toEqual(bar.notes)
    })
  })
})

describe('TakeRecorder', () => {
  const engine = (canRecord = true) => {
    const calls: string[] = []
    return {
      calls,
      canRecord,
      startRecording: () => Promise.resolve(void calls.push('start')),
      stopRecording: () => {
        calls.push('stop')
        return Promise.resolve(new Blob(['x'], { type: 'audio/webm' }))
      },
    }
  }

  it('waits for the bar line, then captures audio and MIDI together', async () => {
    const e = engine()
    const states: string[] = []
    const recorder = new TakeRecorder({ engine: e, onState: (s) => states.push(s) })
    const frames = scheduled(48)
    recorder.arm()
    frames.slice(5, 16).forEach((f) => recorder.handleFrame(f))
    expect(recorder.state).toBe('armed')
    expect(e.calls).toEqual([])
    frames.slice(16).forEach((f) => recorder.handleFrame(f))
    expect(recorder.state).toBe('recording')
    const take = await recorder.finish()
    expect(e.calls).toEqual(['start', 'stop'])
    expect(states).toEqual(['armed', 'recording', 'idle'])
    expect(take?.audio?.type).toBe('audio/webm')
    expect(take?.name).toMatch(/^crypto-fm-\d{8}-\d{6}$/)
    const kicks = parseMidi(take!.midi).tracks[1].notes.filter((n) => n.midi === 36)
    expect(kicks[0].tick).toBe(0)
  })

  it('returns nothing when cancelled before the bar line', async () => {
    const e = engine()
    const recorder = new TakeRecorder({ engine: e, onState: () => {} })
    recorder.arm()
    expect(await recorder.finish()).toBeNull()
    expect(e.calls).toEqual([])
  })

  it('still records MIDI when the browser cannot record audio', async () => {
    const recorder = new TakeRecorder({ engine: engine(false), onState: () => {} })
    recorder.arm()
    scheduled(16).forEach((f) => recorder.handleFrame(f))
    const take = await recorder.finish()
    expect(take?.audio).toBeNull()
    expect(take?.midi.length).toBeGreaterThan(100)
  })

  it('names files after the container the browser used', () => {
    expect(audioExtension('audio/webm;codecs=opus')).toBe('webm')
    expect(audioExtension('audio/mp4')).toBe('m4a')
    expect(audioExtension('audio/ogg;codecs=opus')).toBe('ogg')
  })
})

describe('WAV export', () => {
  it('writes a valid 16-bit header and clamps samples', () => {
    const wav = new DataView(encodeWav([new Float32Array([0, 1, -1, 2]), new Float32Array([0.5, 0, 0, -3])], 48_000))
    const tag = (o: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => wav.getUint8(o + i)))
    expect([tag(0), tag(8), tag(36)]).toEqual(['RIFF', 'WAVE', 'data'])
    expect(wav.getUint16(22, true)).toBe(2)
    expect(wav.getUint32(24, true)).toBe(48_000)
    expect(wav.getUint32(40, true)).toBe(16)
    const samples = Array.from({ length: 8 }, (_, i) => wav.getInt16(44 + i * 2, true))
    expect(samples).toEqual([0, 16384, 32767, 0, -32767, 0, 32767, -32767])
  })
})
