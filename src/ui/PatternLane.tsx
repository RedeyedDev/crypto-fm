import { useStation } from '../store/station'
import { STEPS_PER_BAR } from '../music/types'
import type { DrumSound, InstrumentId, NoteEvent } from '../music/types'

/** Drums that never play in the same genre share a row. */
const DRUM_ROWS: Partial<Record<InstrumentId, readonly (readonly DrumSound[])[]>> = {
  perc: [['clap', 'snare'], ['percA'], ['percB'], ['kick']],
  hats: [['hatOpen'], ['hatClosed']],
}

/** The bar being played: drums as one row per sound, pitched parts as a small piano roll. */
export function PatternLane({ id, className }: { id: InstrumentId; className?: string }) {
  const pattern = useStation((s) => s.pattern)
  const step = useStation((s) => s.step)
  const rows = DRUM_ROWS[id]
  const events = pattern?.events.filter((e) => e.instrument === id) ?? []
  const held: NoteEvent[] =
    id === 'atmos' && pattern
      ? pattern.held.map((midi) => ({ instrument: id, step: 0, midi, velocity: 0.6, length: STEPS_PER_BAR }))
      : []
  const notes = [...held, ...events]

  const pitches = notes.map((n) => n.midi)
  const lowest = Math.min(...pitches)
  const range = Math.max(...pitches) - lowest
  const span = Math.max(7, range)
  // Centre parts that move within a few semitones.
  const low = lowest - Math.floor((span - range) / 2)
  const rowCount = rows ? rows.length : span + 1
  const rowOf = (n: NoteEvent) => (rows ? rows.findIndex((row) => row.includes(n.drum!)) : rowCount - 1 - (n.midi - low))
  const rowHeight = 40 / rowCount
  const noteHeight = Math.max(3, rowHeight - 1)

  return (
    <svg viewBox="0 0 160 40" preserveAspectRatio="none" className={`w-full bg-panel ${className ?? ''}`} aria-hidden>
      {[0, 4, 8, 12].map((beat) => (
        <rect key={beat} x={beat * 10} width={0.5} height={40} className="fill-line" />
      ))}
      {step >= 0 && <rect x={step * 10} width={10} height={40} className="fill-raised" />}
      {notes.map((n, i) => {
        const width = Math.min(rows ? 1 : n.length, STEPS_PER_BAR - n.step) * 10 - 1
        const sounding = step >= n.step && step < n.step + Math.max(1, rows ? 1 : n.length)
        return (
          <rect
            key={i}
            x={n.step * 10 + 0.5}
            y={rowOf(n) * rowHeight + (rowHeight - noteHeight) / 2}
            width={Math.max(3, width)}
            height={noteHeight}
            className={sounding ? 'fill-market' : 'fill-text'}
            opacity={sounding ? 1 : 0.3 + 0.5 * n.velocity}
          />
        )
      })}
    </svg>
  )
}
