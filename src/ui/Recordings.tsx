import type { ReactNode } from 'react'
import { formatClock, formatDuration } from '../lib/format'
import { audioExtension } from '../recording/takeRecorder'
import type { Take } from '../recording/takeRecorder'
import { useStation } from '../store/station'
import { DownloadIcon, Select, Toggle } from './controls'
import { useStationController } from './stationContext'
import { useWavDownload } from './useWavDownload'

export function Recordings() {
  const takes = useStation((s) => s.takes)
  return (
    <section aria-label="Recordings" className="border-t border-line px-4 py-4 rack:border-t-0 rack:border-l rack:px-6">
      <h2 className="cond mb-3 text-3xl">Recordings</h2>
      {takes.length === 0 ? (
        <p className="text-dim">
          Record captures audio and MIDI together, starting on the next bar. MIDI files keep one track per instrument.
        </p>
      ) : (
        <>
          <p className="mb-3 text-dim">Save the recordings you want to keep. The others are lost when you close the tab.</p>
          <ul>
            {takes.map((take) => (
              <TakeRow key={take.id} take={take} />
            ))}
          </ul>
        </>
      )}
      <MidiOut />
    </section>
  )
}

function TakeRow({ take }: { take: Take }) {
  const station = useStationController()
  const wav = useWavDownload(take)
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-line py-2.5">
      <span className="fig mr-auto">
        {formatClock(take.startedAt)} <span className="text-dim">{formatDuration(take.durationMs)}</span>
      </span>
      {take.audio ? (
        <>
          <SaveButton format="WAV" disabled={wav.converting} onClick={wav.download}>
            {wav.converting ? 'Saving' : 'WAV'}
          </SaveButton>
          <SaveButton format={audioExtension(take.audio.type).toUpperCase()} onClick={() => station.downloadAudio(take)} />
        </>
      ) : (
        <span className="text-xs text-dim">No audio in this browser</span>
      )}
      <SaveButton format="MIDI" onClick={() => station.downloadMidi(take)} />
      <button
        type="button"
        aria-label="Delete recording"
        title="Delete recording"
        className="size-9 text-dim hover:text-text"
        onClick={() => station.removeTake(take.id)}
      >
        ✕
      </button>
    </li>
  )
}

interface SaveButtonProps {
  format: string
  disabled?: boolean
  onClick: () => void
  children?: ReactNode
}

function SaveButton({ format, disabled, onClick, children = format }: SaveButtonProps) {
  return (
    <button
      type="button"
      aria-label={`Save ${format}`}
      title={`Save ${format}`}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 items-center gap-1.5 border border-line px-2.5 font-semibold hover:border-dim disabled:text-dim"
    >
      <DownloadIcon className="size-3" />
      {children}
    </button>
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
            on="border-acid text-acid"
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
