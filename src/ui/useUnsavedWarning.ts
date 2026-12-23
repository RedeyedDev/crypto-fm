import { useEffect } from 'react'
import { hasUnsavedTakes, useStation } from '../store/station'

/** Recordings exist only in this tab, so the browser asks before closing it with any that were not downloaded. */
export function useUnsavedWarning(): void {
  const atRisk = useStation((s) => s.recording === 'recording' || hasUnsavedTakes(s))
  useEffect(() => {
    if (!atRisk) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [atRisk])
}
