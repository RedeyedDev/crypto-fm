import type { MarketMode, ProviderStatus } from '../market/types'
import { useStation } from '../store/station'
import { Logo } from './Logo'
import { handleRadioKeys } from './radioKeys'
import { useStationController } from './stationContext'
import { useNow } from './useNow'
import { setView } from './useView'
import type { View } from './useView'

const VIEWS: { id: View; label: string }[] = [
  { id: 'listen', label: 'Listen' },
  { id: 'studio', label: 'Studio' },
]

const MODES: { id: MarketMode; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'simulation', label: 'Simulation' },
]

export function Header({ view }: { view: View }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 rack:px-6">
      {view === 'studio' && (
        <h1 style={{ viewTransitionName: 'wordmark' }}>
          <Logo small className="h-9 w-auto rack:h-10" />
        </h1>
      )}
      <Tally />
      <Listeners />
      <div className="order-last flex w-full flex-wrap items-center justify-between gap-x-5 gap-y-2 rack:order-none rack:ml-auto rack:w-auto">
        <Connections />
        <ModeSwitch />
      </div>
      <div role="group" aria-label="View" className="ml-auto flex gap-4 rack:ml-0">
        {VIEWS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={id === view}
            onClick={() => setView(id)}
            className={`cond border-b-4 py-1.5 text-2xl transition-colors ${
              id === view ? 'border-text' : 'border-transparent text-dim hover:text-text'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </header>
  )
}

/** The studio's tally light: what state the station is in, in two words. */
function Tally() {
  const playback = useStation((s) => s.playback)
  const recording = useStation((s) => s.recording)
  const mode = useStation((s) => s.mode)
  const stale = useStation((s) => s.snapshot?.global.stale ?? true)
  const { text, tone } = ((): { text: string; tone: string } => {
    if (recording === 'recording') return { text: 'Recording', tone: 'border-rec bg-rec text-ink' }
    if (playback === 'starting') return { text: 'Starting', tone: 'border-line text-text' }
    if (playback === 'stopped') return { text: 'Off air', tone: 'border-line text-dim' }
    if (stale) return { text: 'No signal', tone: 'border-warn text-warn' }
    if (mode === 'simulation') return { text: 'Simulated', tone: 'border-warn bg-warn text-ink' }
    return { text: 'On air', tone: 'border-acid bg-acid text-ink' }
  })()
  return (
    <span role="status" className={`cond flex h-9 items-center border px-3 text-xl transition-colors ${tone}`}>
      {text}
    </span>
  )
}

/** How many people are playing the station right now. Hidden when nobody is or the number is unknown. */
function Listeners() {
  const count = useStation((s) => s.listeners)
  if (!count) return null
  return (
    <p className="arrive whitespace-nowrap text-dim">
      <span className="fig font-semibold text-text">{count.toLocaleString('en-US')}</span> listening
    </p>
  )
}

function ModeSwitch() {
  const station = useStationController()
  const mode = useStation((s) => s.mode)
  return (
    <div role="radiogroup" aria-label="Market data source" onKeyDown={handleRadioKeys} className="flex">
      {MODES.map(({ id, label }) => {
        const active = id === mode
        const tone = id === 'live' ? 'border-acid text-acid' : 'border-warn text-warn'
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => station.setMode(id)}
            className={`-ml-px h-9 border px-3 font-semibold transition-colors first:ml-0 ${
              active ? `relative ${tone}` : 'border-line text-dim hover:text-text'
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

function Connections() {
  const mode = useStation((s) => s.mode)
  const statuses = useStation((s) => s.statuses)
  if (mode === 'simulation') return <p className="text-xs text-warn">Generated prices, not market data</p>
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1" aria-label="Connection status">
      {statuses.map((status) => (
        <Connection key={status.id} status={status} />
      ))}
    </ul>
  )
}

function Connection({ status }: { status: ProviderStatus }) {
  const now = useNow(status.state === 'reconnecting')
  const { text, mark } = describe(status, now)
  return (
    <li className="flex items-center gap-2 text-xs" data-testid={`status-${status.id}`} data-state={status.state}>
      <span className={`h-3 w-1 ${mark}`} aria-hidden />
      <span>{status.label}</span>
      <span className="fig text-dim">{text}</span>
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
      return { text: wait > 0 ? `lost, retry in ${wait} s` : 'reconnecting', mark: 'bg-warn blink' }
    }
    case 'connecting':
      return { text: 'connecting', mark: 'bg-dim blink' }
    case 'idle':
      return { text: 'off', mark: 'bg-line' }
  }
}
