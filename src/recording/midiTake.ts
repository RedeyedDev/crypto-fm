import type { ScheduledFrame } from '../audio/types'
import { INSTRUMENTS, INSTRUMENT_LABELS, INSTRUMENT_SOURCES } from '../music/types'
import type { InstrumentId } from '../music/types'
import { encodeMidi } from './midiFile'
import type { MidiNote } from './midiFile'

export const PPQ = 480
export const TICKS_PER_STEP = PPQ / 4

/** MIDI routing shared by file export and live MIDI output. Programs are General MIDI. */
export const MIDI_ROUTING: Record<InstrumentId, { channel: number; program?: number }> = {
  perc: { channel: 9 },
  hats: { channel: 9 },
  bass: { channel: 0, program: 38 },
  lead: { channel: 1, program: 80 },
  arp: { channel: 2, program: 81 },
  atmos: { channel: 3, program: 89 },
}

/**
 * Collects scheduled steps into a multi-track MIDI file.
 *
 * Notes are taken from the composer, not from the mixer, so muted channels are
 * exported too: muting is a listening decision, and in a DAW every track can be
 * muted again.
 */
export class MidiTake {
  private readonly notes = Object.fromEntries(INSTRUMENTS.map((id) => [id, []])) as unknown as Record<
    InstrumentId,
    MidiNote[]
  >
  private readonly tempos: { tick: number; bpm: number }[] = []
  private firstStep: number | null = null
  private endTick = 0

  add({ frame, swing, stepSec }: ScheduledFrame): void {
    this.firstStep ??= frame.absStep
    const base = (frame.absStep - this.firstStep) * TICKS_PER_STEP
    this.endTick = base + TICKS_PER_STEP

    const bpm = 15 / stepSec
    const last = this.tempos[this.tempos.length - 1]
    if (!last || Math.abs(last.bpm - bpm) >= 0.05) this.tempos.push({ tick: base, bpm })

    const start = base + (frame.step % 2 === 1 ? swing * TICKS_PER_STEP : 0)
    for (const event of frame.events) {
      const hits = event.ratchet ?? 1
      const spacing = TICKS_PER_STEP / hits
      for (let i = 0; i < hits; i++) {
        this.notes[event.instrument].push({
          tick: Math.round(start + i * spacing),
          duration: Math.round(hits > 1 ? spacing * 0.8 : event.length * TICKS_PER_STEP),
          midi: event.midi,
          velocity: event.velocity,
        })
      }
    }
  }

  get noteCount(): number {
    return INSTRUMENTS.reduce((n, id) => n + this.notes[id].length, 0)
  }

  encode(name: string): Uint8Array<ArrayBuffer> {
    return encodeMidi({
      name,
      ppq: PPQ,
      tempos: this.tempos,
      tracks: INSTRUMENTS.map((id) => ({
        name: `${INSTRUMENT_LABELS[id]} (${INSTRUMENT_SOURCES[id]})`,
        ...MIDI_ROUTING[id],
        // Notes still ringing when the take ends are closed there.
        notes: this.notes[id].map((n) => ({ ...n, duration: Math.max(1, Math.min(n.duration, this.endTick - n.tick)) })),
      })),
    })
  }
}
