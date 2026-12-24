import { getPreset } from '../music/presets'
import { NOTE_NAMES, SCALE_IDS, SCALE_LABELS } from '../music/theory'
import { useStation } from '../store/station'
import { Console } from './Console'
import { Fader, Select, Toggle } from './controls'
import { EventLog } from './EventLog'
import { MarketModulation } from './MarketModulation'
import { MoodPanel } from './MoodPanel'
import { Recordings } from './Recordings'
import { SignalField } from './SignalField'
import { StationDial } from './StationDial'
import { useStationController } from './stationContext'
import { useHeardMood } from './useMood'
import { VibeDial } from './VibeDial'

const KEY_OPTIONS = NOTE_NAMES.map((name, value) => ({ value, label: name.replace('#', '♯') }))
const SCALE_OPTIONS = SCALE_IDS.map((value) => ({ value, label: SCALE_LABELS[value] }))

export function StudioView() {
  return (
    <main className="flex-1">
      <StationDial />
      <VibeDial />
      <div className="grid border-b border-line rack:grid-cols-[26rem_minmax(0,1fr)]">
        <div className="flex flex-col justify-between gap-4 px-4 py-4 rack:px-6">
          <Tempo />
          <Tonality />
        </div>
        <SignalField axis className="h-36 w-full border-line px-4 pt-3 pb-1 max-rack:border-t rack:h-48 rack:border-l rack:px-6" />
      </div>
      <MoodPanel />
      <Console />
      <MarketModulation />
      <div className="grid rack:grid-cols-[minmax(0,1fr)_28rem]">
        <EventLog />
        <Recordings />
      </div>
      <p className="border-t border-line px-4 py-4 text-xs text-dim rack:px-6">
        Prices from Binance spot and Hyperliquid perpetuals. The music reacts to the market; it does not predict it and is not
        financial advice.
      </p>
    </main>
  )
}

function Tempo() {
  const station = useStationController()
  const bpm = useStation((s) => s.params?.bpm ?? s.manualBpm)
  const auto = useStation((s) => s.bpmAuto)
  const manual = useStation((s) => s.manualBpm)
  const moodEnabled = useStation((s) => s.mood.enabled)
  const [min, max] = getPreset(useStation((s) => s.presetId)).bpmRange
  const bar = useStation((s) => s.pattern?.bar ?? null)
  const step = useStation((s) => s.step)
  const shown = auto ? bpm : manual
  return (
    <div className="flex items-end gap-5">
      <div className="w-36 shrink-0">
        <p className="cond text-7xl tabular-nums" data-testid="bpm">
          {bpm.toFixed(1)}
        </p>
        <p className="fig mt-1 text-dim">
          BPM{bar !== null && `, bar ${bar + 1} beat ${Math.floor(Math.max(0, step) / 4) + 1}`}
        </p>
      </div>
      <div className="min-w-0 flex-1">
        <Toggle
          pressed={auto}
          label={`Tempo follows market ${moodEnabled ? 'energy' : 'volatility'}`}
          on="border-market text-market"
          className="mb-1 h-9 w-full px-3 font-semibold whitespace-nowrap"
          onClick={() => station.setBpmAuto(!auto)}
        >
          Follow market
        </Toggle>
        <Fader
          label="Tempo"
          value={shown}
          min={min}
          max={max}
          step={0.5}
          valueText={`${shown.toFixed(1)} BPM`}
          onChange={(v) => station.setManualBpm(v)}
        />
        <div className="fig flex justify-between text-xs text-dim" aria-hidden>
          <span>{min}</span>
          <span>{max}</span>
        </div>
      </div>
    </div>
  )
}

function Tonality() {
  const station = useStationController()
  const tonality = useStation((s) => s.tonality)
  const { enabled, followMode } = useStation((s) => s.mood)
  const heard = useHeardMood()
  const following = enabled && followMode
  // While the scale follows the mood, the control shows what is playing. Choosing one takes over.
  const scale = following && heard ? heard.tonality.scale : tonality.scale
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-2">
      <Select
        label="Key"
        value={tonality.root}
        options={KEY_OPTIONS}
        onChange={(root) => station.setTonality({ ...tonality, root })}
      />
      <Select
        label="Scale"
        value={scale}
        options={SCALE_OPTIONS}
        onChange={(next) => station.setScale(next)}
      />
      {enabled && (
        <Toggle
          pressed={followMode}
          label="Scale follows market mood"
          on="border-market text-market"
          className="h-11 px-3 font-semibold whitespace-nowrap"
          onClick={() => (followMode ? station.setScale(scale) : station.setMood({ followMode: true }))}
        >
          Follow mood
        </Toggle>
      )}
    </div>
  )
}
