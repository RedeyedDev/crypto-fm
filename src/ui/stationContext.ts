import { createContext, useContext } from 'react'
import type { Station } from '../app/station'

export const StationContext = createContext<Station | null>(null)

/** The controller behind every control in the interface. */
export function useStationController(): Station {
  const station = useContext(StationContext)
  if (!station) throw new Error('StationContext is missing')
  return station
}
