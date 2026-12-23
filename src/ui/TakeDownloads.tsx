import { useState } from 'react'
import { audioExtension } from '../recording/takeRecorder'
import type { Take } from '../recording/takeRecorder'
import { useStationController } from './stationContext'

const BUTTON = 'h-9 shrink-0 border border-line px-3 font-semibold hover:border-dim disabled:text-dim'

/** Download buttons of a take. `original` adds the browser's own audio format. */
export function TakeDownloads({ take, original = false }: { take: Take; original?: boolean }) {
  const station = useStationController()
  const [converting, setConverting] = useState(false)
  return (
    <>
      {take.audio ? (
        <button
          type="button"
          className={BUTTON}
          disabled={converting}
          onClick={() => {
            setConverting(true)
            void station.downloadWav(take).finally(() => setConverting(false))
          }}
        >
          {converting ? 'Converting' : 'WAV'}
        </button>
      ) : (
        original && <span className="text-xs text-dim">No audio in this browser</span>
      )}
      {original && take.audio && (
        <button type="button" className={BUTTON} onClick={() => station.downloadAudio(take)}>
          {audioExtension(take.audio.type).toUpperCase()}
        </button>
      )}
      <button type="button" className={BUTTON} onClick={() => station.downloadMidi(take)}>
        MIDI
      </button>
    </>
  )
}
