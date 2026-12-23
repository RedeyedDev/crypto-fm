import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { prefersReducedMotion } from './useFrameLoop'

/** Listen is the radio, Studio the console behind it. Kept in the URL so either can be linked. */
export type View = 'listen' | 'studio'

const listeners = new Set<() => void>()
const read = (): View => (window.location.hash === '#studio' ? 'studio' : 'listen')

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  window.addEventListener('hashchange', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
    window.removeEventListener('hashchange', listener)
  }
}

export const useView = (): View => useSyncExternalStore(subscribe, read)

/** Only the presentation changes: the station lives above both views, so playback continues. */
export function setView(view: View): void {
  if (view === read()) return
  const change = () => {
    window.history.pushState(null, '', view === 'studio' ? '#studio' : window.location.pathname + window.location.search)
    flushSync(() => listeners.forEach((listener) => listener()))
    window.scrollTo(0, 0)
  }
  if (typeof document.startViewTransition === 'function' && !prefersReducedMotion()) document.startViewTransition(change)
  else change()
}
