import { useEffect, useState } from 'react'
import type { FocusEvent } from 'react'

/**
 * Shows the items in turns. Starts with a random one, so nobody is always first.
 * Spread `hold` on the element: while it is hovered or has keyboard focus, the turn
 * does not end, so a click never lands on an item that has just been swapped in.
 */
export function useRotation<T>(items: readonly T[], seconds: number) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * items.length))
  const [held, setHeld] = useState(false)
  const count = items.length

  useEffect(() => {
    if (held || count < 2) return
    const timer = setInterval(() => {
      // A turn nobody can see does not count.
      if (!document.hidden) setIndex((i) => (i + 1) % count)
    }, seconds * 1_000)
    return () => clearInterval(timer)
  }, [held, count, seconds])

  const hold = {
    onPointerEnter: () => setHeld(true),
    onPointerLeave: () => setHeld(false),
    // A mouse click leaves the focus behind; only keyboard focus means someone is still there.
    onFocus: (event: FocusEvent<HTMLElement>) => setHeld(event.currentTarget.matches(':focus-visible')),
    onBlur: () => setHeld(false),
  }
  // The list may have become shorter since the last turn.
  return { item: items[index % count] as T | undefined, hold }
}
