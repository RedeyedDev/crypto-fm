import { getPreset } from '../music/presets'
import { NOTE_NAMES, SCALE_IDS, SCALE_LABELS } from '../music/theory'
import { formatDuration } from '../lib/format'
import { useStation } from '../store/station'
import { Fader, Select, Toggle } from './controls'
import { useStationController } from './stationContext'
import { useNow } from './useNow'

const KEY_OPTIONS = NOTE_NAMES.map((name, value) => ({ value, label: name.replace('#', '♯') }))
const SCALE_OPTIONS = SCALE_IDS.map((value) => ({ value, label: SCALE_LABELS[value] }))

export function TransportBar() {
  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-4 border-b border-line px-4 py-4 rack:px-6">
      <h1 className="wide text-xl font-extrabold tracking-tight">Crypto FM</h1>
      <div className="flex items-stretch gap-2">
        <PlayButton />
        <RecordButton />
      </div>
      <Tempo />
      <Tonality />
      <MasterVolume />
    </header>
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
      className={`wide flex h-11 w-28 items-center justify-center gap-2.5 border font-bold transition-colors ${
        playing ? 'border-text text-text hover:bg-raised' : 'border-text bg-text text-ink hover:bg-white'
      }`}
    >
      <svg viewBox="0 0 10 10" className="size-3 fill-current" aria-hidden>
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
      className="flex h-11 min-w-28 items-center justify-center gap-2.5 px-4 text-text"
      onClick={() => void station.toggleRecording()}
    >
      <span className={`size-2.5 rounded-full bg-rec ${recording === 'armed' ? 'opacity-50' : ''}`} />
      {recording === 'idle' && 'Record'}
      {recording === 'armed' && 'Next bar'}
      {recording === 'recording' && <span className="font-mono">{formatDuration(now - (since ?? now))}</span>}
    </Toggle>
  )
}

function Tempo() {
  const station = useStationController()
  const bpm = useStation((s) => s.params?.bpm ?? s.manualBpm)
  const auto = useStation((s) => s.bpmAuto)
  const manual = useStation((s) => s.manualBpm)
  const [min, max] = getPreset(useStation((s) => s.presetId)).bpmRange
  const bar = useStation((s) => s.pattern?.bar ?? null)
  const step = useStation((s) => s.step)
  return (
    <div className="flex max-w-full items-center gap-4">
      <div className="w-24 shrink-0">
        <div className="font-mono text-2xl leading-none font-medium" data-testid="bpm">
          {bpm.toFixed(1)}
        </div>
        <div className="mt-1.5 text-xs text-dim">
          BPM{bar !== null && <span className="font-mono"> · {`${bar + 1}.${Math.floor(Math.max(0, step) / 4) + 1}`}</span>}
        </div>
      </div>
      <div className="w-36 min-w-0">
        <Fader
          label="Tempo"
          value={auto ? bpm : manual}
          min={min}
          max={max}
          step={0.5}
          valueText={`${(auto ? bpm : manual).toFixed(1)} BPM`}
          onChange={(v) => station.setManualBpm(v)}
        />
        <div className="flex justify-between font-mono text-[10px] text-dim" aria-hidden>
          <span>{min}</span>
          <span>{max}</span>
        </div>
      </div>
      <Toggle
        pressed={auto}
        label="Tempo follows market volatility"
        on="border-acid text-acid"
        className="h-9 shrink-0 px-3 whitespace-nowrap"
        onClick={() => station.setBpmAuto(!auto)}
      >
        Follow market
      </Toggle>
    </div>
  )
}

function Tonality() {
  const station = useStationController()
  const tonality = useStation((s) => s.tonality)
  return (
    <div className="flex items-center gap-2">
      <Select
        label="Key"
        value={tonality.root}
        options={KEY_OPTIONS}
        onChange={(root) => station.setTonality({ ...tonality, root })}
      />
      <Select
        label="Scale"
        value={tonality.scale}
        options={SCALE_OPTIONS}
        onChange={(scale) => station.setTonality({ ...tonality, scale })}
      />
    </div>
  )
}

function MasterVolume() {
  const station = useStationController()
  const volume = useStation((s) => s.masterVolume)
  const text = `${Math.round(volume * 100)}%`
  return (
    <div className="flex min-w-48 flex-1 items-center gap-3 rack:max-w-64 rack:ml-auto">
      <span className="text-dim">Master</span>
      <Fader label="Master volume" value={volume} valueText={text} onChange={(v) => station.setMasterVolume(v)} />
      <span className="w-10 text-right font-mono text-xs">{text}</span>
    </div>
  )
}
