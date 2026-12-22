import { useRef } from 'react'
import { formatBps, formatPrice, formatRate, formatUsd } from '../lib/format'
import type { AssetId, MarketSnapshot } from '../market/types'
import { describeInstrumentState } from '../music/derive'
import { getPreset } from '../music/presets'
import { INSTRUMENTS, INSTRUMENT_LABELS, INSTRUMENT_SOURCES } from '../music/types'
import type { InstrumentId } from '../music/types'
import { useStation } from '../store/station'
import { Fader, InputBar, Toggle } from './controls'
import { PatternLane } from './PatternLane'
import { SensitivityControl } from './SensitivityControl'
import { SeriesChart } from './SeriesChart'
import { useStationController } from './stationContext'
import { useFrameLoop } from './useFrameLoop'

const GRID =
  'grid grid-cols-2 gap-x-5 gap-y-3 md:grid-cols-4 rack:grid-cols-[8.5rem_minmax(8rem,1fr)_10rem_7.5rem_minmax(16rem,1.7fr)_13rem] rack:gap-x-6'

/** One row per instrument, read left to right: the asset, its metric, the part it plays, the mixer channel. */
export function RoutingRack() {
  return (
    <section aria-label="Instruments and mixer">
      <div className={`${GRID} hidden! px-6 pt-4 pb-1 text-xs text-dim rack:grid!`} aria-hidden>
        <span>Market</span>
        <span>Last two minutes</span>
        <span>Input</span>
        <span>Sensitivity</span>
        <span>Instrument</span>
        <span>Mixer</span>
      </div>
      {INSTRUMENTS.map((id) => (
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
  return (
    <div
      role="group"
      aria-label={INSTRUMENT_LABELS[id]}
      className={`${GRID} items-center border-b border-line px-4 py-3 rack:px-6`}
    >
      {source === 'MARKET' ? <MarketSource /> : <AssetSource id={source} />}
      <SeriesChart id={source} />
      <Metric id={id} />
      <SensitivityControl id={id === 'atmos' ? 'density' : id} />
      <Part id={id} />
      <MixerStrip id={id} />
    </div>
  )
}

function AssetSource({ id }: { id: AssetId }) {
  const metrics = useStation((s) => s.snapshot?.assets[id] ?? null)
  const time = useStation((s) => s.snapshot?.time ?? 0)
  const waiting = !metrics || metrics.lastTradeAt === null
  return (
    <div>
      <div className="wide text-base leading-tight font-bold">{id}</div>
      <div className={`font-mono text-xs ${metrics?.stale ? 'text-dim' : ''}`} data-testid={`price-${id}`}>
        {formatPrice(metrics?.price ?? null)}
      </div>
      {metrics?.stale && (
        <div className="mt-0.5 text-xs text-warn">
          {waiting ? 'Waiting for trades' : `No trades for ${Math.round((time - (metrics.lastTradeAt ?? time)) / 1000)} s`}
        </div>
      )}
    </div>
  )
}

function MarketSource() {
  const stale = useStation((s) => s.snapshot?.global.stale ?? true)
  return (
    <div>
      <div className="wide text-base leading-tight font-bold">All five</div>
      <div className={`text-xs ${stale ? 'text-warn' : 'text-dim'}`}>{stale ? 'Waiting for trades' : 'Combined market'}</div>
    </div>
  )
}

function Metric({ id }: { id: InstrumentId }) {
  const snapshot = useStation((s) => s.snapshot)
  const metric = snapshot ? metricFor(id, snapshot) : null
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-xs text-dim">{metric?.label ?? 'No data'}</span>
        <span className="font-mono text-xs whitespace-nowrap">{metric?.value ?? '—'}</span>
      </div>
      <InputBar value={metric?.norm ?? 0} signed={metric?.signed ?? false} />
    </div>
  )
}

function Part({ id }: { id: InstrumentId }) {
  const params = useStation((s) => s.params)
  const preset = getPreset(useStation((s) => s.presetId))
  return (
    <div className="col-span-2 md:col-span-3 rack:col-span-1">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="font-semibold">{INSTRUMENT_LABELS[id]}</span>
        <span className="truncate text-xs text-dim">{params ? describeInstrumentState(id, preset, params) : ''}</span>
      </div>
      <PatternLane id={id} />
    </div>
  )
}

function MixerStrip({ id }: { id: InstrumentId }) {
  const station = useStationController()
  const channel = useStation((s) => s.mix[id])
  const name = INSTRUMENT_LABELS[id]
  const text = `${Math.round(channel.volume * 100)}%`
  return (
    <div className="col-span-2 md:col-span-1">
      <div className="flex items-center gap-2">
        <Toggle
          pressed={channel.mute}
          label={`Mute ${name}`}
          className="size-7 shrink-0 text-xs font-bold"
          onClick={() => station.toggleMute(id)}
        >
          M
        </Toggle>
        <Toggle
          pressed={channel.solo}
          label={`Solo ${name}`}
          on="border-violet bg-violet text-ink"
          className="size-7 shrink-0 text-xs font-bold"
          onClick={() => station.toggleSolo(id)}
        >
          S
        </Toggle>
        <Fader
          label={`${name} volume`}
          value={channel.volume}
          valueText={text}
          onChange={(v) => station.setChannelVolume(id, v)}
        />
      </div>
      <LevelMeter id={id} />
    </div>
  )
}

function LevelMeter({ id }: { id: InstrumentId }) {
  const { engine } = useStationController()
  const bar = useRef<HTMLDivElement>(null)
  useFrameLoop(() => {
    // Square root spreads quiet channels over a readable part of the scale.
    const level = Math.min(1, Math.sqrt(engine.readLevel(id)) * 1.3)
    if (bar.current) bar.current.style.transform = `scaleX(${level.toFixed(3)})`
  })
  return (
    <div className="mt-2 h-1 bg-raised" aria-hidden>
      <div ref={bar} data-testid={`level-${id}`} className="h-full origin-left bg-violet" style={{ transform: 'scaleX(0)' }} />
    </div>
  )
}
