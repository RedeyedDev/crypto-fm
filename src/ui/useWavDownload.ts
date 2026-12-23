import { useState } from 'react'
import type { Take } from '../recording/takeRecorder'
import { useStationController } from './stationContext'

/** Converting a long take needs a moment, so the button that starts it can say so. */
export function useWavDownload(take: Take): { converting: boolean; download: () => void } {
  const station = useStationController()
  const [converting, setConverting] = useState(false)
  const download = () => {
    setConverting(true)
    void station.downloadWav(take).finally(() => setConverting(false))
  }
  return { converting, download }
}
