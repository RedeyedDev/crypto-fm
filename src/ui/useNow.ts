import { useEffect, useState } from 'react'

/** Wall-clock time that refreshes twice a second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const update = () => setNow(Date.now())
    update()
    const timer = setInterval(update, 500)
    return () => clearInterval(timer)
  }, [active])
  return now
}
