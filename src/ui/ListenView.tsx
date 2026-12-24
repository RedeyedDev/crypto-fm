import { useRef } from 'react'
import { formatBps, formatPrice } from '../lib/format'
import { ASSETS } from '../market/types'
import type { AssetId } from '../market/types'
import { getPreset } from '../music/presets'
import { tonalityLabel } from '../music/theory'
import { INSTRUMENTS, INSTRUMENT_LABELS, INSTRUMENT_SOURCES } from '../music/types'
import type { InstrumentId } from '../music/types'
import { useStation } from '../store/station'
import { Logo } from './Logo'
import { MoodMeter } from './MoodMeter'
import { PatternLane } from './PatternLane'
import { SignalField } from './SignalField'
import { OffAirSponsor } from './SponsorSlots'
import { StationDial } from './StationDial'
import { useStationController } from './stationContext'
import { prefersReducedMotion, useFrameLoop } from './useFrameLoop'
import { useHeardMood } from './useMood'
import { VibeDial } from './VibeDial'

export function ListenView() {
  return (
    <main className="flex flex-1 flex-col">
      <div className="grid items-end gap-x-10 gap-y-4 px-4 pt-1 lg:grid-cols-[minmax(0,1fr)_auto] rack:px-6">
        <h1 style={{ viewTransitionName: 'wordmark' }}>
          <Logo className="max-h-[26dvh] w-full" />
        </h1>
        <div className="lg:w-60">
          <NowPlaying />
          <MoodMeter className="mt-3 lg:mt-4" />
        </div>
      </div>
      <div className="relative mt-5 flex min-h-44 lg:mt-2 flex-1 basis-0">
        <SignalField className="absolute inset-0 size-full px-4 rack:px-6" />
        <OffAirSponsor />
      </div>
      <div className="mt-4 lg:mt-2">
        <StationDial />
        <VibeDial />
      </div>
      <section aria-label="The five coins playing" className="grid md:grid-cols-5">
        {ASSETS.map((asset) => (
          <Player key={asset} asset={asset} />
        ))}
      </section>
    </main>
  )
}

function NowPlaying() {
  const bpm = useStation((s) => s.params?.bpm ?? s.manualBpm)
  const chosen = useStation((s) => s.tonality)
  const tonality = useHeardMood()?.tonality ?? chosen
  const preset = getPreset(useStation((s) => s.presetId))
  return (
    <div className="flex items-end gap-x-6 lg:flex-col lg:items-start lg:gap-y-2">
      <p className="cond text-6xl tabular-nums lg:text-8xl">
        <span data-testid="bpm">{bpm.toFixed(1)}</span>
        <span className="ml-1.5 text-2xl text-dim">BPM</span>
      </p>
      <p className="cond pb-1 text-2xl lg:pb-0 lg:text-3xl">
        <span className="block">{tonalityLabel(tonality).replace('#', '♯')}</span>
        <span className="block text-dim">{preset.name}</span>
      </p>
    </div>
  )
}

const instrumentOf = (asset: AssetId): InstrumentId => INSTRUMENTS.find((id) => INSTRUMENT_SOURCES[id] === asset)!

/** One coin as a member of the band. */
function Player({ asset }: { asset: AssetId }) {
  const metrics = useStation((s) => s.snapshot?.assets[asset] ?? null)
  const id = instrumentOf(asset)
  const stale = metrics?.stale ?? true
  return (
    <div
      role="group"
      aria-label={`${asset} plays ${INSTRUMENT_LABELS[id]}`}
      className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.5rem] items-center gap-x-3 border-b border-line px-4 py-1.5 last:border-b-0 md:block md:border-b-0 md:border-l md:px-3 md:py-3 lg:py-2 md:first:border-l-0 rack:first:pl-6 rack:last:pr-6"
    >
      <div className="md:flex md:h-8 md:items-end md:justify-between">
        <Ticker id={id} text={asset} />
        <span className="hidden text-dim lg:block">{INSTRUMENT_LABELS[id]}</span>
      </div>
      <div className="md:my-2">
        <span className="mb-0.5 block text-xs text-dim lg:hidden">{INSTRUMENT_LABELS[id]}</span>
        <PatternLane id={id} className="h-4 md:h-8" />
      </div>
      <div className="fig text-right leading-tight md:flex md:justify-between md:gap-2 md:text-left">
        <div data-testid={`price-${asset}`} className={stale ? 'text-dim' : ''}>
          {formatPrice(metrics?.price ?? null)}
        </div>
        <div className={stale ? 'text-warn' : 'text-market'}>
          {stale || !metrics ? 'No trades' : formatBps(metrics.raw.priceChangeBps)}
        </div>
      </div>
    </div>
  )
}

/** The coin's name is its level meter: the letters widen with the sound of its instrument. */
function Ticker({ id, text }: { id: InstrumentId; text: string }) {
  const { engine } = useStationController()
  const ref = useRef<HTMLSpanElement>(null)
  const eased = useRef(0)
  useFrameLoop(() => {
    if (!ref.current || prefersReducedMotion()) return
    const level = Math.min(1, Math.sqrt(engine.readLevel(id)) * 1.3)
    eased.current += (level - eased.current) * (level > eased.current ? 0.5 : 0.12)
    ref.current.style.fontStretch = `${(62 + 63 * eased.current).toFixed(1)}%`
  })
  return (
    <span ref={ref} className="cond block text-2xl whitespace-nowrap md:text-3xl">
      {text}
    </span>
  )
}
