import { useEffect, useState } from 'react'
import { formatDuration } from '../lib/format'
import type { MappingEvent } from '../music/mapper'
import type { Take } from '../recording/takeRecorder'
import { useStation } from '../store/station'
import { DownloadIcon, Fader, Toggle } from './controls'
import { OnAirSponsor } from './SponsorSlots'
import { useStationController } from './stationContext'
import { useNow } from './useNow'
import { useWavDownload } from './useWavDownload'

/** Transport and master volume. Stays in place in both views, so Play is always where it was. */
export function Deck() {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-ink px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:gap-x-4 rack:flex-nowrap rack:px-6 rack:pt-3">
      <PlayButton />
      <RecordButton />
      <div className="order-first flex w-full min-w-0 items-center gap-x-4 gap-y-1 max-md:flex-col max-md:items-stretch rack:order-none rack:w-auto rack:flex-1 rack:pl-2">
        <Caption />
        <OnAirSponsor />
      </div>
      <MasterVolume />
    </div>
  )
}

function PlayButton() {
  const station = useStationController()
  const playback = useStation((s) => s.playback)
  const playing = playback === 'playing'
  return (
    <button
      type="button"
      onClick={() => void (playing ? station.stop() : station.play())}
      disabled={playback === 'starting'}
      className={`cond flex h-14 flex-1 items-center justify-center gap-3 border text-4xl transition-colors md:h-16 md:w-52 md:flex-none ${
        playing ? 'border-text text-text hover:bg-raised' : 'border-acid bg-acid text-ink hover:border-text hover:bg-text'
      }`}
    >
      <svg viewBox="0 0 10 10" className="size-6 fill-current" aria-hidden>
        {playing ? <rect width="10" height="10" /> : <path d="M1 0 L10 5 L1 10 Z" />}
      </svg>
      {playing ? 'Stop' : 'Play'}
    </button>
  )
}

function RecordButton() {
  const station = useStationController()
  const recording = useStation((s) => s.recording)
  const since = useStation((s) => s.recordingSince)
  const now = useNow(recording === 'recording')
  const label = recording === 'idle' ? 'Record' : recording === 'armed' ? 'Cancel recording' : 'Finish recording'
  return (
    <Toggle
      pressed={recording !== 'idle'}
      label={label}
      on="border-rec text-text"
      className="cond flex h-14 min-w-14 shrink-0 items-center justify-center gap-3 px-3 text-2xl whitespace-nowrap text-text md:h-16 md:w-44"
      onClick={() => void station.toggleRecording()}
    >
      <span className={`size-3.5 rounded-full bg-rec ${recording === 'armed' ? 'blink' : ''}`} aria-hidden />
      {recording === 'idle' && <span className="max-md:hidden">Record</span>}
      {recording === 'armed' && 'Next bar'}
      {recording === 'recording' && (
        <span className="tabular-nums">
          <span className="max-md:hidden">Finish </span>
          {formatDuration(now - (since ?? now))}
        </span>
      )}
    </Toggle>
  )
}

/** One line on what is happening: how to start, why it is silent, a finished take, or what the market just changed. */
function Caption() {
  const station = useStationController()
  const error = useStation((s) => s.error)
  const mode = useStation((s) => s.mode)
  const playback = useStation((s) => s.playback)
  const stale = useStation((s) => s.snapshot?.global.stale ?? true)
  const lost = useStation((s) => s.statuses.some((status) => status.state === 'reconnecting'))
  const latestTake = useStation((s) => s.takes.find((take) => take.id === s.latestTakeId) ?? null)
  const event = useHeldEvent()
  const playing = playback === 'playing'

  if (error) return <CaptionBox title="Playback problem" detail={error} warn />
  if (latestTake) return <TakeNotice key={latestTake.id} take={latestTake} />
  if (mode === 'live' && stale && (playing || lost)) {
    return (
      <CaptionBox title="No live trades yet" detail="The instruments stay silent until data arrives." warn>
        <button
          type="button"
          onClick={() => station.setMode('simulation')}
          className="h-9 shrink-0 border border-warn px-3 font-semibold text-warn hover:bg-warn hover:text-ink"
        >
          Use simulation
        </button>
      </CaptionBox>
    )
  }
  if (!playing) return <CaptionBox title="The market is the DJ" detail="Five coins, five instruments. Press Play to hear them trade." />
  if (!event || event.mode !== mode) return <CaptionBox title="Listening to the market" detail="The first change is on its way." />
  return (
    <CaptionBox
      key={event.id}
      title={`${event.source === 'MARKET' ? 'Market' : event.source} ${event.metric} ${event.value}`}
      detail={`${event.target}: ${event.effect}`}
    />
  )
}

/** Hands over a finished take right where it was recorded, in either view. */
function TakeNotice({ take }: { take: Take }) {
  const station = useStationController()
  const saved = useStation((s) => s.savedTakeIds.includes(take.id))
  const wav = useWavDownload(take)
  const action = wav.converting ? 'Saving' : saved ? 'Saved' : 'Save recording'
  return (
    <div
      role="group"
      aria-label="Finished recording"
      className="arrive flex min-w-0 items-center gap-2 md:flex-1"
    >
      <button
        type="button"
        disabled={wav.converting}
        onClick={take.audio ? wav.download : () => station.downloadMidi(take)}
        className={`cond flex h-12 items-center justify-center gap-2 border border-text px-3 text-xl whitespace-nowrap md:gap-2.5 md:px-4 md:text-2xl transition-colors max-md:flex-1 ${
          saved || wav.converting ? 'hover:bg-raised' : 'bg-text text-ink hover:bg-raised hover:text-text'
        }`}
      >
        <DownloadIcon className="size-4" />
        {action}
        <span className="tabular-nums">{formatDuration(take.durationMs)}</span>
      </button>
      {take.audio && (
        <button
          type="button"
          aria-label="Save MIDI"
          title="Save MIDI"
          onClick={() => station.downloadMidi(take)}
          className="cond h-12 border border-line px-2.5 text-xl hover:border-dim md:px-3 md:text-2xl"
        >
          MIDI
        </button>
      )}
      <button
        type="button"
        aria-label="Hide this message"
        title="Hide this message"
        className="h-11 w-9 shrink-0 text-dim md:w-11 hover:text-text"
        onClick={() => station.dismissLatestTake()}
      >
        ✕
      </button>
      <p className="min-w-0 truncate text-dim max-md:hidden rack:max-xl:hidden">
        {saved ? 'Look in your downloads folder.' : 'Lost when you close the tab.'}
      </p>
    </div>
  )
}

interface CaptionBoxProps {
  title: string
  detail: string
  warn?: boolean
  children?: React.ReactNode
}

function CaptionBox({ title, detail, warn = false, children }: CaptionBoxProps) {
  return (
    <div className="arrive flex min-w-0 items-center justify-between gap-4 md:flex-1 rack:justify-start">
      <div className="min-w-0">
        <p className={`cond truncate pb-0.5 text-2xl ${warn ? 'text-warn' : ''}`}>{title}</p>
        <p className="truncate text-dim">{detail}</p>
      </div>
      {children}
    </div>
  )
}

/** The newest log entry, held long enough to be read. */
function useHeldEvent(): MappingEvent | null {
  const [event, setEvent] = useState(() => useStation.getState().events[0] ?? null)
  useEffect(() => {
    const timer = setInterval(() => setEvent(useStation.getState().events[0] ?? null), 2_500)
    return () => clearInterval(timer)
  }, [])
  return event
}

function MasterVolume() {
  const station = useStationController()
  const volume = useStation((s) => s.masterVolume)
  const text = `${Math.round(volume * 100)}%`
  return (
    <div className="flex w-24 shrink-0 items-center gap-3 md:ml-auto md:w-72 rack:w-56">
      <span className="text-dim max-md:hidden">Volume</span>
      <Fader label="Master volume" value={volume} valueText={text} onChange={(v) => station.setMasterVolume(v)} />
      <span className="fig w-10 shrink-0 text-right max-md:hidden">{text}</span>
    </div>
  )
}
