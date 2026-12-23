import { useRef, useState } from 'react'
import { formatBps, formatPrice, formatRate, formatUsd } from '../lib/format'
import type { AssetId, MarketSnapshot } from '../market/types'
import { describeInstrumentState } from '../music/derive'
import { getPreset } from '../music/presets'
import { INSTRUMENT_LABELS, INSTRUMENT_SOURCES } from '../music/types'
import type { InstrumentId } from '../music/types'
import { useStation } from '../store/station'
import { Fader, InputBar, Toggle } from './controls'
import { PatternLane } from './PatternLane'
import { SensitivityControl } from './SensitivityControl'
import { SeriesChart } from './SeriesChart'
import { useStationController } from './stationContext'
import { useFrameLoop } from './useFrameLoop'

/** The coins in the same order as in Listen, then the channel they share. */
const STRIPS: readonly InstrumentId[] = ['bass', 'lead', 'arp', 'perc', 'hats', 'atmos']

/** A mixing console. Signal runs down each strip: market in, the part it plays, the channel out. */
export function Console() {
  return (
    <section aria-label="Instruments and mixer" className="grid border-b border-line md:grid-cols-3 rack:grid-cols-6">
      {STRIPS.map((id) => (
        <Channel key={id} id={id} />
      ))}
    </section>
  )
}

interface MetricView {
  label: string
  value: string
  norm: number
  signed: boolean
}

/** The metric that primarily drives each instrument, as listed in the README mapping table. */
function metricFor(id: InstrumentId, snapshot: MarketSnapshot): MetricView {
  const { BTC, ETH, SOL, HYPE, DOGE } = snapshot.assets
  switch (id) {
    case 'bass':
      return { label: 'Momentum', value: formatBps(BTC.raw.momentumBps), norm: BTC.norm.momentum, signed: true }
    case 'lead':
      return { label: 'Price change', value: formatBps(ETH.raw.priceChangeBps), norm: ETH.norm.priceChange, signed: true }
    case 'arp':
      return { label: 'Volatility', value: formatBps(SOL.raw.volatilityBps, false), norm: SOL.norm.volatility, signed: false }
    case 'perc':
      return { label: 'Activity', value: `${formatUsd(HYPE.raw.volumePerSec)}/s`, norm: HYPE.norm.activity, signed: false }
    case 'hats':
      return { label: 'Trades', value: formatRate(DOGE.raw.tradesPerSec), norm: DOGE.norm.frequency, signed: false }
    case 'atmos': {
      const { raw, norm } = snapshot.global
      return { label: 'Total volume', value: `${formatUsd(raw.volumePerSec)}/s`, norm: norm.volume, signed: false }
    }
  }
}

function Channel({ id }: { id: InstrumentId }) {
  const source = INSTRUMENT_SOURCES[id]
  const name = INSTRUMENT_LABELS[id]
  /** Phones show one line per channel and unfold the controls on demand. */
  const [open, setOpen] = useState(false)
  const folded = open ? '' : 'max-md:hidden'
  return (
    <div
      role="group"
      aria-label={name}
      className="flex min-w-0 flex-col border-line px-4 py-3 max-md:not-first:border-t md:py-4 md:max-rack:not-nth-[3n+1]:border-l md:max-rack:nth-[n+4]:border-t rack:not-first:border-l rack:first:pl-6 rack:last:pr-6"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        {source === 'MARKET' ? <MarketSource /> : <AssetSource id={source} />}
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${name} controls`}
          onClick={() => setOpen(!open)}
          className="h-11 border border-line px-4 font-semibold md:hidden"
        >
          {open ? 'Close' : 'Adjust'}
        </button>
      </div>
      <div className={folded}>
        <div className="mt-3">
          <SeriesChart id={source} />
        </div>
        <Metric id={id} />
        <div className="mt-2">
          <SensitivityControl id={id === 'atmos' ? 'density' : id} />
        </div>
      </div>
      <Part id={id} folded={folded} />
      <MixerStrip id={id} folded={folded} />
    </div>
  )
}

function AssetSource({ id }: { id: AssetId }) {
  const metrics = useStation((s) => s.snapshot?.assets[id] ?? null)
  const time = useStation((s) => s.snapshot?.time ?? 0)
  const waiting = !metrics || metrics.lastTradeAt === null
  return (
    <div>
      <h2 className="cond text-4xl">{id}</h2>
      <p className={`fig mt-1 ${metrics?.stale ? 'text-dim' : 'text-market'}`} data-testid={`price-${id}`}>
        {formatPrice(metrics?.price ?? null)}
      </p>
      {metrics?.stale && (
        <p className="text-xs text-warn">
          {waiting ? 'Waiting for trades' : `No trades for ${Math.round((time - (metrics.lastTradeAt ?? time)) / 1000)} s`}
        </p>
      )}
    </div>
  )
}

function MarketSource() {
  const stale = useStation((s) => s.snapshot?.global.stale ?? true)
  return (
    <div>
      <h2 className="cond text-4xl">All five</h2>
      <p className={`mt-1 ${stale ? 'text-warn' : 'text-dim'}`}>{stale ? 'Waiting for trades' : 'Combined market'}</p>
    </div>
  )
}

function Metric({ id }: { id: InstrumentId }) {
  const snapshot = useStation((s) => s.snapshot)
  const metric = snapshot ? metricFor(id, snapshot) : null
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-dim">{metric?.label ?? 'No data'}</span>
        <span className="fig whitespace-nowrap">{metric?.value ?? '—'}</span>
      </div>
      <InputBar value={metric?.norm ?? 0} signed={metric?.signed ?? false} />
    </div>
  )
}

function Part({ id, folded }: { id: InstrumentId; folded: string }) {
  const params = useStation((s) => s.params)
  const preset = getPreset(useStation((s) => s.presetId))
  return (
    <div className="mt-3 border-line md:border-t md:pt-3">
      <h3 className="cond mb-1.5 text-2xl">{INSTRUMENT_LABELS[id]}</h3>
      <PatternLane id={id} className="h-8 md:h-20" />
      <p className={`mt-1.5 text-xs text-dim md:min-h-8 ${folded}`}>
        {params ? describeInstrumentState(id, preset, params) : ''}
      </p>
    </div>
  )
}

function MixerStrip({ id, folded }: { id: InstrumentId; folded: string }) {
  const station = useStationController()
  const channel = useStation((s) => s.mix[id])
  const name = INSTRUMENT_LABELS[id]
  const text = `${Math.round(channel.volume * 100)}%`
  return (
    <div className="mt-2 flex flex-col gap-2 md:mt-auto md:h-44 md:flex-row md:gap-3 md:pt-3">
      <LevelMeter id={id} />
      <div className={`flex items-center gap-3 md:h-full md:flex-1 ${folded}`}>
        <Fader
          className="fader-upright"
          label={`${name} volume`}
          value={channel.volume}
          valueText={text}
          onChange={(v) => station.setChannelVolume(id, v)}
        />
        <div className="flex shrink-0 items-center gap-2 md:ml-auto md:h-full md:flex-col md:items-stretch">
          <Toggle
            pressed={channel.mute}
            label={`Mute ${name}`}
            className="h-11 px-3 font-semibold md:h-9"
            onClick={() => station.toggleMute(id)}
          >
            Mute
          </Toggle>
          <Toggle
            pressed={channel.solo}
            label={`Solo ${name}`}
            on="border-acid bg-acid text-ink"
            className="h-11 px-3 font-semibold md:h-9"
            onClick={() => station.toggleSolo(id)}
          >
            Solo
          </Toggle>
          <span className="fig w-10 text-right md:mt-auto md:w-auto">{text}</span>
        </div>
      </div>
    </div>
  )
}

function LevelMeter({ id }: { id: InstrumentId }) {
  const { engine } = useStationController()
  const bar = useRef<HTMLDivElement>(null)
  useFrameLoop(() => {
    // Square root spreads quiet channels over a readable part of the scale.
    const level = Math.min(1, Math.sqrt(engine.readLevel(id)) * 1.3)
    bar.current?.style.setProperty('--level', level.toFixed(3))
  })
  return (
    <div className="h-1.5 bg-raised md:h-full md:w-3" aria-hidden>
      <div
        ref={bar}
        data-testid={`level-${id}`}
        className="h-full origin-left scale-x-(--level) bg-text md:origin-bottom md:scale-x-100 md:scale-y-(--level)"
      />
    </div>
  )
}
