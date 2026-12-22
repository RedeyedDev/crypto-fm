import { useState } from 'react'
import { formatClock } from '../lib/format'
import type { MappingEvent } from '../music/mapper'
import { useStation } from '../store/station'
import { useStationController } from './stationContext'

const COLLAPSED_ROWS = 4

/** What the market did and what the music did about it, newest first. */
export function EventLog() {
  const station = useStationController()
  const events = useStation((s) => s.events)
  const [open, setOpen] = useState(false)
  const visible = open ? events : events.slice(0, COLLAPSED_ROWS)
  return (
    <section aria-label="Event log" className="min-w-0 flex-1 px-4 py-4 rack:px-6">
      <div className="mb-3 flex items-center gap-4">
        <h2 className="wide font-bold">What changed the music</h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="event-log"
          onClick={() => setOpen(!open)}
          className="ml-auto text-dim underline decoration-line underline-offset-4 hover:text-text"
        >
          {open ? 'Show less' : `Show all ${events.length}`}
        </button>
        {open && events.length > 0 && (
          <button
            type="button"
            onClick={() => station.clearEvents()}
            className="text-dim underline decoration-line underline-offset-4 hover:text-text"
          >
            Clear
          </button>
        )}
      </div>
      <ol id="event-log" className={open ? 'max-h-96 overflow-y-auto' : ''}>
        {visible.length === 0 && (
          <li className="py-2 text-dim">Nothing yet. Entries appear when a market move changes a musical parameter.</li>
        )}
        {visible.map((event) => (
          <Entry key={event.id} event={event} />
        ))}
      </ol>
    </section>
  )
}

function Entry({ event }: { event: MappingEvent }) {
  const up = event.direction === 'up'
  return (
    <li className="grid gap-x-4 border-t border-line py-2 md:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1.2fr)]">
      <span className="font-mono text-xs leading-5 text-dim">
        {formatClock(event.time)}
        {event.mode === 'simulation' && <span className="text-warn"> sim</span>}
      </span>
      <span className="min-w-0">
        <span className="text-acid" aria-label={up ? 'up' : 'down'}>
          {up ? '▲' : '▼'}
        </span>{' '}
        {event.source === 'MARKET' ? 'Market' : event.source} {event.metric}{' '}
        <span className="font-mono text-xs whitespace-nowrap text-dim">{event.value}</span>
      </span>
      <span className="min-w-0">
        <span className="text-violet-soft">→</span> {event.target}: {event.effect}
        {event.timing === 'next phrase' && <span className="text-dim"> (next phrase)</span>}
      </span>
    </li>
  )
}
