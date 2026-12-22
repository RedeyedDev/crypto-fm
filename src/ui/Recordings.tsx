import { useState } from 'react'
import { formatClock, formatDuration } from '../lib/format'
import { audioExtension } from '../recording/takeRecorder'
import type { Take } from '../recording/takeRecorder'
import { useStation } from '../store/station'
import { Select, Toggle } from './controls'
import { useStationController } from './stationContext'

export function Recordings() {
  const takes = useStation((s) => s.takes)
  return (
    <section aria-label="Recordings" className="border-t border-line px-4 py-4 rack:w-md rack:border-t-0 rack:border-l rack:px-6">
      <h2 className="wide mb-3 font-bold">Recordings</h2>
      {takes.length === 0 ? (
        <p className="text-dim">
          Record captures audio and MIDI together, starting on the next bar. MIDI files keep one track per instrument.
        </p>
      ) : (
        <ul>
          {takes.map((take) => (
            <TakeRow key={take.id} take={take} />
          ))}
        </ul>
      )}
      <MidiOut />
    </section>
  )
}

const LINK = 'h-8 border border-line px-3 hover:border-dim disabled:text-dim'

function TakeRow({ take }: { take: Take }) {
  const station = useStationController()
  const [converting, setConverting] = useState(false)
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-line py-2.5">
      <span className="mr-auto font-mono text-xs">
        {formatClock(take.startedAt)} <span className="text-dim">{formatDuration(take.durationMs)}</span>
      </span>
      {take.audio ? (
        <>
          <button
            type="button"
            className={LINK}
            disabled={converting}
            onClick={() => {
              setConverting(true)
              void station.downloadWav(take).finally(() => setConverting(false))
            }}
          >
            {converting ? 'Converting' : 'WAV'}
          </button>
          <button type="button" className={LINK} onClick={() => station.downloadAudio(take)}>
            {audioExtension(take.audio.type).toUpperCase()}
          </button>
        </>
      ) : (
        <span className="text-xs text-dim">No audio in this browser</span>
      )}
      <button type="button" className={LINK} onClick={() => station.downloadMidi(take)}>
        MIDI
      </button>
      <button
        type="button"
        aria-label="Delete recording"
        title="Delete recording"
        className="size-8 text-dim hover:text-text"
        onClick={() => station.removeTake(take.id)}
      >
        ✕
      </button>
    </li>
  )
}

function MidiOut() {
  const station = useStationController()
  const enabled = useStation((s) => s.midiEnabled)
  const ports = useStation((s) => s.midiPorts)
  const portId = useStation((s) => s.midiPortId)
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
      {station.midiSupported ? (
        <>
          <Toggle
            pressed={enabled}
            label="MIDI output"
            on="border-violet text-violet-soft"
            className="h-9 px-3"
            onClick={() => void station.setMidiEnabled(!enabled)}
          >
            MIDI output
          </Toggle>
          {enabled && ports.length > 0 && (
            <Select
              label="MIDI device"
              value={portId ?? ''}
              options={ports.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(id) => station.selectMidiPort(id)}
            />
          )}
          {enabled && ports.length === 0 && <span className="text-dim">No MIDI devices found</span>}
        </>
      ) : (
        <p className="text-dim">MIDI output needs a browser with Web MIDI, such as Chrome or Edge.</p>
      )}
    </div>
  )
}
