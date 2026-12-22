import { useEffect } from 'react'
import type { Station } from '../app/station'
import { useStation } from '../store/station'
import { Display } from './Display'
import { EventLog } from './EventLog'
import { MarketModulation } from './MarketModulation'
import { Recordings } from './Recordings'
import { RoutingRack } from './RoutingRack'
import { SourceBar } from './SourceBar'
import { StationContext } from './stationContext'
import { TransportBar } from './TransportBar'

export function App({ station }: { station: Station }) {
  useEffect(() => station.connect(), [station])

  // Space plays and stops, as in any music software, unless a control has the focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return
      if (event.target instanceof HTMLElement && event.target.closest('button, input, select, a')) return
      event.preventDefault()
      void (useStation.getState().playback === 'playing' ? station.stop() : station.play())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [station])

  return (
    <StationContext value={station}>
      <div className="mx-auto min-h-dvh max-w-[100rem] border-line min-[100rem]:border-x">
        <TransportBar />
        <SourceBar />
        <main>
          <Display />
          <RoutingRack />
          <MarketModulation />
          <div className="flex flex-col rack:flex-row">
            <EventLog />
            <Recordings />
          </div>
        </main>
        <footer className="border-t border-line px-4 py-4 text-xs text-dim rack:px-6">
          Prices from Binance spot and Hyperliquid perpetuals. The music reacts to the market; it does not predict it and is
          not financial advice.
        </footer>
      </div>
    </StationContext>
  )
}
