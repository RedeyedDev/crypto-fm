import type { ReactNode } from 'react'
import { formatBps, formatHz, formatRatio, formatUsd } from '../lib/format'
import { currentProgression, describeProgression, filterCutoff } from '../music/derive'
import { getPreset } from '../music/presets'
import { TENSION_LEVELS } from '../music/types'
import type { MappingId } from '../music/types'
import { useStation } from '../store/station'
import { InputBar } from './controls'
import { SensitivityControl } from './SensitivityControl'

/** The three market-wide routes, which shape every instrument at once. */
export function MarketModulation() {
  const global = useStation((s) => s.snapshot?.global ?? null)
  const params = useStation((s) => s.params)
  const preset = getPreset(useStation((s) => s.presetId))
  const side = params ? (params.stereo > 0.02 ? 'right' : params.stereo < -0.02 ? 'left' : 'centre') : '—'

  return (
    <section aria-label="Market-wide modulation" className="grid border-b border-line md:grid-cols-3">
      <Route
        id="density"
        input="Total volume"
        value={global ? `${formatUsd(global.raw.volumePerSec)}/s` : '—'}
        norm={global?.norm.volume ?? 0}
        output="Rhythmic density"
      >
        {params && `${Math.round(params.density * 100)}% of optional notes`}
      </Route>
      <Route
        id="filterTempo"
        input="Volatility"
        value={global ? formatBps(global.raw.volatilityBps, false) : '—'}
        norm={global?.norm.volatility ?? 0}
        output={params?.mood ? 'Filter' : 'Filter and tempo'}
      >
        {params &&
          `${formatHz(filterCutoff(preset, params.filter))}, ${params.mood ? 'together with the mood' : `${params.bpm.toFixed(1)} BPM`}`}
      </Route>
      <Route
        id="stereoTension"
        input="Buy/sell imbalance"
        value={global ? formatRatio(global.raw.imbalance) : '—'}
        norm={global?.norm.imbalance ?? 0}
        signed
        output="Stereo and tension"
      >
        {params &&
          `${side === 'centre' ? 'Centre' : `${Math.round(Math.abs(params.stereo) * 100)}% ${side}`}, tension ${params.tensionLevel + 1} of ${TENSION_LEVELS}, ${describeProgression(currentProgression(preset, params))}`}
      </Route>
    </section>
  )
}

interface RouteProps {
  id: MappingId
  input: string
  value: string
  norm: number
  signed?: boolean
  output: string
  children: ReactNode
}

function Route({ id, input, value, norm, signed = false, output, children }: RouteProps) {
  return (
    <div className="border-line px-4 py-4 not-first:border-t md:not-first:border-t-0 md:not-first:border-l rack:px-6">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="text-dim">{input}</span>
        <span className="fig">{value}</span>
      </div>
      <InputBar value={norm} signed={signed} />
      <div className="mt-2">
        <SensitivityControl id={id} />
      </div>
      <h2 className="cond mt-3 text-3xl">{output}</h2>
      <p className="fig mt-1 text-dim">{children}</p>
    </div>
  )
}
