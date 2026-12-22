import { SENSITIVITY_MAX, SENSITIVITY_MIN } from '../music/types'
import type { MappingId } from '../music/types'
import { useStation } from '../store/station'
import { Fader } from './controls'
import { useStationController } from './stationContext'

const LABELS: Record<MappingId, string> = {
  bass: 'BTC to bassline sensitivity',
  lead: 'ETH to lead sensitivity',
  arp: 'SOL to arpeggiator sensitivity',
  perc: 'HYPE to percussion sensitivity',
  hats: 'DOGE to hi-hats sensitivity',
  density: 'Volume to density sensitivity',
  filterTempo: 'Volatility to filter and tempo sensitivity',
  stereoTension: 'Imbalance to stereo and tension sensitivity',
}

/** How strongly a market metric moves the music. 0 switches the influence off. */
export function SensitivityControl({ id }: { id: MappingId }) {
  const station = useStationController()
  const value = useStation((s) => s.sensitivity[id])
  const text = `×${value.toFixed(1)}`
  return (
    <div className="flex items-center gap-2.5">
      <Fader
        label={LABELS[id]}
        value={value}
        min={SENSITIVITY_MIN}
        max={SENSITIVITY_MAX}
        step={0.1}
        valueText={value === 0 ? 'off' : text}
        tone="var(--color-acid)"
        onChange={(v) => station.setSensitivity(id, v)}
      />
      <span className="w-9 shrink-0 text-right font-mono text-xs">{value === 0 ? 'off' : text}</span>
    </div>
  )
}
