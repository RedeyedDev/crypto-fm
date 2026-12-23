import { useEffect } from 'react'
import type { Station } from '../app/station'
import { useStation } from '../store/station'
import { Deck } from './Deck'
import { Header } from './Header'
import { ListenView } from './ListenView'
import { StationContext } from './stationContext'
import { StudioView } from './StudioView'
import { useUnsavedWarning } from './useUnsavedWarning'
import { useView } from './useView'

export function App({ station }: { station: Station }) {
  const view = useView()
  const mode = useStation((s) => s.mode)
  useEffect(() => station.connect(), [station])
  useUnsavedWarning()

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
      <div data-mode={mode} className="mx-auto flex min-h-dvh max-w-[120rem] flex-col">
        <Header view={view} />
        {view === 'studio' ? <StudioView /> : <ListenView />}
        <Deck />
      </div>
    </StationContext>
  )
}
