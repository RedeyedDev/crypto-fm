/** Minimal Standard MIDI File (format 1) writer. */

export interface MidiNote {
  tick: number
  duration: number
  midi: number
  /** 0..1 */
  velocity: number
}

export interface MidiTrack {
  name: string
  /** Zero-based MIDI channel (9 = General MIDI drums). */
  channel: number
  /** General MIDI program, so the file sounds sensible before any sound design. */
  program?: number
  notes: readonly MidiNote[]
}

export interface MidiSong {
  name: string
  /** Ticks per quarter note. */
  ppq: number
  tempos: readonly { tick: number; bpm: number }[]
  tracks: readonly MidiTrack[]
}

interface TimedBytes {
  tick: number
  /** Orders events that share a tick: note-offs go before note-ons. */
  order: number
  bytes: number[]
}

const text = (value: string): number[] => Array.from(new TextEncoder().encode(value))
const u16 = (v: number): number[] => [(v >> 8) & 0xff, v & 0xff]
const u32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
const clampInt = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(v)))

/** Variable-length quantity: seven bits per byte, most significant first. */
export function encodeVarLen(value: number): number[] {
  let v = Math.max(0, Math.round(value))
  const bytes = [v & 0x7f]
  while ((v >>= 7) > 0) bytes.unshift((v & 0x7f) | 0x80)
  return bytes
}

const meta = (type: number, data: number[]): number[] => [0xff, type, ...encodeVarLen(data.length), ...data]

function chunk(events: TimedBytes[]): number[] {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.order - b.order)
  const body: number[] = []
  let last = 0
  for (const event of sorted) {
    for (const byte of encodeVarLen(event.tick - last)) body.push(byte)
    for (const byte of event.bytes) body.push(byte)
    last = event.tick
  }
  body.push(0, ...meta(0x2f, []))
  return [...text('MTrk'), ...u32(body.length)].concat(body)
}

/** Shortens notes that would overlap the next note of the same pitch, which MIDI cannot represent. */
function withoutOverlaps(notes: readonly MidiNote[]): MidiNote[] {
  const sorted = notes.map((n) => ({ ...n })).sort((a, b) => a.tick - b.tick)
  const lastByPitch = new Map<number, MidiNote>()
  for (const note of sorted) {
    const previous = lastByPitch.get(note.midi)
    if (previous && previous.tick + previous.duration > note.tick) {
      previous.duration = Math.max(1, note.tick - previous.tick)
    }
    lastByPitch.set(note.midi, note)
  }
  return sorted
}

export function encodeMidi(song: MidiSong): Uint8Array<ArrayBuffer> {
  const conductor: TimedBytes[] = [
    { tick: 0, order: 0, bytes: meta(0x03, text(song.name)) },
    { tick: 0, order: 1, bytes: meta(0x58, [4, 2, 24, 8]) }, // 4/4
  ]
  for (const { tick, bpm } of song.tempos) {
    const microseconds = clampInt(60_000_000 / bpm, 1, 0xffffff)
    conductor.push({ tick, order: 2, bytes: meta(0x51, u32(microseconds).slice(1)) })
  }

  const chunks = [chunk(conductor)]
  for (const track of song.tracks) {
    const events: TimedBytes[] = [{ tick: 0, order: 0, bytes: meta(0x03, text(track.name)) }]
    if (track.program !== undefined) {
      events.push({ tick: 0, order: 1, bytes: [0xc0 | track.channel, track.program] })
    }
    for (const note of withoutOverlaps(track.notes)) {
      const pitch = clampInt(note.midi, 0, 127)
      const start = Math.max(0, Math.round(note.tick))
      const end = start + Math.max(1, Math.round(note.duration))
      events.push({ tick: start, order: 3, bytes: [0x90 | track.channel, pitch, clampInt(note.velocity * 127, 1, 127)] })
      events.push({ tick: end, order: 2, bytes: [0x80 | track.channel, pitch, 0] })
    }
    chunks.push(chunk(events))
  }

  const header = [...text('MThd'), ...u32(6), ...u16(1), ...u16(chunks.length), ...u16(song.ppq)]
  const total = header.length + chunks.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(total)
  out.set(header, 0)
  let offset = header.length
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return out
}
