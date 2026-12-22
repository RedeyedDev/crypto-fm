import type { ScheduledFrame } from '../audio/types'
import type { InstrumentId } from '../music/types'
import { MIDI_ROUTING } from './midiTake'

export interface MidiPort {
  id: string
  name: string
}

/** Sends the composition to external instruments through Web MIDI, where the browser has it. */
export class MidiOutput {
  private access: MIDIAccess | null = null
  private output: MIDIOutput | null = null
  private readonly onPorts: (ports: MidiPort[]) => void

  constructor(onPorts: (ports: MidiPort[]) => void) {
    this.onPorts = onPorts
  }

  get supported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
  }

  /** Asks for permission and lists the available outputs. */
  async enable(): Promise<void> {
    if (!this.access) {
      this.access = await navigator.requestMIDIAccess()
      this.access.onstatechange = () => this.onPorts(this.ports())
    }
    this.onPorts(this.ports())
  }

  select(id: string | null): void {
    this.silence()
    this.output = (id && this.access?.outputs.get(id)) || null
  }

  /** Queues one step with precise timestamps. Channels that are not audible are skipped. */
  send({ frame, stepSec, swing, delayMs }: ScheduledFrame, gains: Record<InstrumentId, number>): void {
    if (!this.output) return
    const stepMs = stepSec * 1000
    const start = performance.now() + delayMs + (frame.step % 2 === 1 ? swing * stepMs : 0)
    for (const event of frame.events) {
      if (gains[event.instrument] === 0) continue
      const { channel } = MIDI_ROUTING[event.instrument]
      const velocity = Math.max(1, Math.round(event.velocity * 127))
      const hits = event.ratchet ?? 1
      const length = hits > 1 ? stepMs / hits : event.length * stepMs
      for (let i = 0; i < hits; i++) {
        const at = start + (i * stepMs) / hits
        this.output.send([0x90 | channel, event.midi, velocity], at)
        this.output.send([0x80 | channel, event.midi, 0], at + length * 0.95)
      }
    }
  }

  /** All notes off, after anything already queued by the scheduler has gone out. */
  silence(): void {
    if (!this.output) return
    const at = performance.now() + 250
    for (const channel of new Set(Object.values(MIDI_ROUTING).map((r) => r.channel))) {
      this.output.send([0xb0 | channel, 123, 0], at)
    }
  }

  private ports(): MidiPort[] {
    return this.access ? Array.from(this.access.outputs.values(), (o) => ({ id: o.id, name: o.name ?? o.id })) : []
  }
}
