import { useEffect, useRef, useState } from 'react'
import { clamp01 } from '../lib/math'
import { PRESETS } from '../music/presets'
import type { PresetDefinition, PresetId } from '../music/presets'
import type { BarPattern } from '../music/types'
import { useStation } from '../store/station'
import { handleRadioKeys } from './radioKeys'
import { StationSponsor } from './SponsorSlots'
import { SPONSORS } from './sponsors'
import { useStationController } from './stationContext'
import { useSponsorTurn } from './useSponsorTurn'

/** From slow to fast, so the dial reads like a tuning scale in BPM. */
const DIAL = [...PRESETS].sort((a, b) => a.bpmRange[0] - b.bpmRange[0] || a.bpmRange[1] - b.bpmRange[1])

/**
 * Genres as stations on a radio dial. The scale is tempo: every tick is one BPM,
 * and the needle stands at the tempo being played, so it drifts with the market.
 */
export function StationDial() {
  const station = useStationController()
  const presetId = useStation((s) => s.presetId)
  const bpm = useStation((s) => s.params?.bpm ?? s.manualBpm)
  const playing = useStation((s) => s.playback === 'playing')
  const pattern = useStation((s) => s.pattern)
  /** While playing, a new station comes in on the next bar: until then the old bar is still sounding. */
  const [request, setRequest] = useState<{ id: PresetId; during: BarPattern | null } | null>(null)
  const tuning = playing && request?.id === presetId && request.during === pattern

  const index = DIAL.findIndex((p) => p.id === presetId)
  const [min, max] = DIAL[index].bpmRange
  const needle = ((index + clamp01((bpm - min) / (max - min))) / DIAL.length) * 100

  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // On narrow screens the dial is wider than the display: bring the station to the middle.
    const el = scroller.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    el.scrollTo({ left: ((index + 0.5) / DIAL.length) * el.scrollWidth - el.clientWidth / 2, behavior: 'smooth' })
  }, [index])

  return (
    <div ref={scroller} className="no-scrollbar overflow-x-auto border-y border-line">
      <div
        role="radiogroup"
        aria-label="Genre"
        onKeyDown={handleRadioKeys}
        className="relative grid min-w-[77rem] grid-cols-8 lg:min-w-0"
      >
        {DIAL.map((preset) => (
          <StationStop
            key={preset.id}
            preset={preset}
            active={preset.id === presetId}
            tuning={tuning && preset.id === presetId}
            onSelect={() => {
              if (preset.id === presetId) return
              setRequest({ id: preset.id, during: pattern })
              station.setPreset(preset.id)
            }}
          />
        ))}
        <div
          aria-hidden
          className={`pointer-events-none absolute top-0 h-7 w-[5px] -translate-x-1/2 bg-acid transition-[left] duration-500 ease-out ${tuning ? 'blink' : ''}`}
          style={{ left: `${needle}%` }}
        />
      </div>
    </div>
  )
}

interface StopProps {
  preset: PresetDefinition
  active: boolean
  tuning: boolean
  onSelect: () => void
}

function StationStop({ preset, active, tuning, onSelect }: StopProps) {
  const [min, max] = preset.bpmRange
  const ticks = Array.from({ length: max - min + 1 }, (_, i) => min + i)
  const { sponsor, hold } = useSponsorTurn(SPONSORS.stations[preset.id])
  return (
    <div className="flex min-w-0 flex-col border-l border-line first:border-l-0 rack:first:[--inset:1.5rem]">
      <button
        type="button"
        role="radio"
        aria-checked={active}
        aria-label={`${preset.name}, ${min} to ${max} BPM`}
        tabIndex={active ? 0 : -1}
        onClick={onSelect}
        className={`${sponsor ? 'pb-1' : 'pb-3'} flex grow flex-col text-left transition-colors focus-visible:-outline-offset-2 ${
          active ? 'text-text' : 'text-dim hover:bg-panel hover:text-text'
        }`}
      >
        <span className="mb-2 flex h-7 w-full items-start justify-between" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick} className={`w-px ${active ? 'bg-text' : 'bg-line'} ${tick % 5 === 0 ? 'h-5' : 'h-2.5'}`} />
          ))}
        </span>
        <span className="cond pr-2 pl-(--inset,0.75rem) text-2xl whitespace-nowrap lg:max-xl:text-xl 2xl:text-[1.75rem]">{preset.name}</span>
        <span className="fig mt-1 pr-2 pl-(--inset,0.75rem) text-xs text-dim">{tuning ? 'On the next bar' : `${min}–${max} BPM`}</span>
      </button>
      {sponsor && <StationSponsor sponsor={sponsor} hold={hold} />}
    </div>
  )
}
