import type { MarketMode, ProviderStatus } from '../market/types'
import { PRESETS } from '../music/presets'
import { useStation } from '../store/station'
import { useStationController } from './stationContext'
import { useNow } from './useNow'

const MODES: { id: MarketMode; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'simulation', label: 'Simulation' },
]

export function SourceBar() {
  return (
    <div className="flex flex-col border-b border-line rack:flex-row">
      <PresetBank />
      <DataSource />
    </div>
  )
}

function PresetBank() {
  const station = useStationController()
  const presetId = useStation((s) => s.presetId)
  return (
    <div role="radiogroup" aria-label="Music preset" className="grid flex-1 grid-cols-2 sm:grid-cols-5">
      {PRESETS.map((preset) => {
        const active = preset.id === presetId
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => station.setPreset(preset.id)}
            className={`border-t-2 px-4 py-3 text-left transition-colors rack:first:pl-6 ${
              active ? 'border-violet bg-raised text-text' : 'border-transparent text-dim hover:bg-panel hover:text-text'
            }`}
          >
            <span className="block font-semibold">{preset.name}</span>
            <span className="font-mono text-[11px] text-dim">
              {preset.bpmRange[0]}–{preset.bpmRange[1]}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function DataSource() {
  const station = useStationController()
  const mode = useStation((s) => s.mode)
  const statuses = useStation((s) => s.statuses)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-4 py-3 rack:border-t-0 rack:border-l rack:px-6">
      <div role="radiogroup" aria-label="Market data source" className="flex">
        {MODES.map(({ id, label }) => {
          const active = id === mode
          const tone = id === 'live' ? 'border-acid bg-acid text-ink' : 'border-warn bg-warn text-ink'
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => station.setMode(id)}
              className={`-ml-px h-9 border px-3.5 font-semibold transition-colors first:ml-0 ${
                active ? `relative ${tone}` : 'border-line text-dim hover:text-text'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1" aria-label="Connection status">
        {mode === 'simulation' ? (
          <li className="text-xs text-warn">Generated prices, not market data</li>
        ) : (
          statuses.map((status) => <Connection key={status.id} status={status} />)
        )}
      </ul>
    </div>
  )
}

function Connection({ status }: { status: ProviderStatus }) {
  const now = useNow(status.state === 'reconnecting')
  const { text, mark } = describe(status, now)
  return (
    <li className="flex items-center gap-2 text-xs" data-testid={`status-${status.id}`} data-state={status.state}>
      <span className={`size-2 rounded-full ${mark}`} aria-hidden />
      <span>{status.label}</span>
      <span className="text-dim">{text}</span>
    </li>
  )
}

function describe(status: ProviderStatus, now: number): { text: string; mark: string } {
  switch (status.state) {
    case 'open':
      return status.lastMessageAt === null
        ? { text: 'waiting for data', mark: 'bg-warn' }
        : { text: 'connected', mark: 'bg-acid' }
    case 'reconnecting': {
      const wait = Math.max(0, Math.ceil(((status.retryAt ?? now) - now) / 1000))
      return { text: wait > 0 ? `lost, retry in ${wait} s` : 'reconnecting', mark: 'bg-warn' }
    }
    case 'connecting':
      return { text: 'connecting', mark: 'border border-dim' }
    case 'idle':
      return { text: 'off', mark: 'border border-dim' }
  }
}
