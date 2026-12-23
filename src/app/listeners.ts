import { useStation } from '../store/station'

/** A short interruption keeps the last number; after this it is no longer true enough to show. */
const FORGET_MS = 10_000
const RETRY_MS = 30_000

/**
 * Tells the counter whether this page is playing and stores how many pages are.
 * Without an answer the count stays null and the interface shows nothing.
 */
export function connectListeners(url: string): () => void {
  let source: EventSource | null = null
  let playing: boolean | null = null
  let forget: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined

  const open = () => {
    clearTimeout(retry)
    source?.close()
    const stream = new EventSource(`${url}?playing=${playing ? 1 : 0}`)
    source = stream
    stream.onmessage = ({ data }) => {
      clearTimeout(forget)
      forget = undefined
      const listeners = Number(data)
      useStation.setState({ listeners: Number.isInteger(listeners) && listeners >= 0 ? listeners : null })
    }
    stream.onerror = () => {
      forget ??= setTimeout(() => useStation.setState({ listeners: null }), FORGET_MS)
      // The browser reconnects by itself after a lost connection, but not after a refusal.
      if (stream.readyState === EventSource.CLOSED) {
        clearTimeout(retry)
        retry = setTimeout(open, RETRY_MS)
      }
    }
  }

  const follow = () => {
    const now = useStation.getState().playback === 'playing'
    if (now === playing) return
    playing = now
    open()
  }
  const unsubscribe = useStation.subscribe(follow)
  follow()

  return () => {
    unsubscribe()
    source?.close()
    clearTimeout(forget)
    clearTimeout(retry)
    useStation.setState({ listeners: null })
  }
}
