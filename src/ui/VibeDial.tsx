import { useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { VIBES, VIBE_IDS } from '../music/mood/vibes'
import type { VibeId } from '../music/mood/vibes'
import type { BarPattern } from '../music/types'
import { useStation } from '../store/station'
import { handleRadioKeys } from './radioKeys'
import { useStationController } from './stationContext'

/** Angle between two positions of the knob. */
const STOP_DEG = 40
const angleOf = (index: number) => (index - (VIBE_IDS.length - 1) / 2) * STOP_DEG

/**
 * How catchy or strange the music is: a rotary switch with one position per vibe, and a
 * button for another melody. Both are heard from the next bar on. Vibes are part of the
 * Mood Engine, so without it there is nothing to turn.
 */
export function VibeDial() {
  const station = useStationController()
  const { enabled, vibe } = useStation((s) => s.mood)
  const playing = useStation((s) => s.playback === 'playing')
  const pattern = useStation((s) => s.pattern)
  /** The bar that was sounding when another melody was asked for. */
  const [asked, setAsked] = useState<BarPattern | null>(null)
  if (!enabled) return null

  const heard = pattern?.harmony?.vibe
  const turning = playing && heard !== undefined && heard !== vibe
  const rewriting = playing && asked !== null && asked === pattern
  const select = (next: VibeId) => {
    if (next !== vibe) station.setMood({ vibe: next })
  }
  return (
    <section
      aria-label="Vibe"
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line px-4 py-2 md:grid-cols-[auto_auto_minmax(0,1fr)_auto] md:gap-x-5 md:py-1.5 rack:px-6"
    >
      <Knob index={VIBE_IDS.indexOf(vibe)} blinking={turning} onTurn={(index) => select(VIBE_IDS[index])} />
      <div role="radiogroup" aria-label="Vibe" onKeyDown={handleRadioKeys} className="-ml-1.5 flex max-md:col-span-2 md:-ml-2">
        {VIBE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === vibe}
            tabIndex={id === vibe ? 0 : -1}
            title={VIBES[id].line}
            onClick={() => select(id)}
            className={`cond h-9 px-1.5 text-xl transition-colors md:h-11 md:px-2 md:text-2xl ${id === vibe ? 'text-text' : 'text-dim hover:text-text'}`}
          >
            {VIBES[id].label}
          </button>
        ))}
      </div>
      <p className="text-dim max-md:text-xs" data-testid="vibe-line">
        {turning ? 'Comes in on the next bar' : VIBES[vibe].line}
      </p>
      <button
        type="button"
        disabled={!playing}
        title="Another melody from the next bar on"
        onClick={() => {
          setAsked(pattern)
          station.newHook()
        }}
        className={`h-9 border border-line px-3 font-semibold whitespace-nowrap transition-colors enabled:hover:border-dim disabled:text-dim ${rewriting ? 'blink' : ''}`}
      >
        New hook
      </button>
    </section>
  )
}

/** The switch itself, for pointers. Keyboards and screen readers use the labels beside it. */
function Knob({ index, blinking, onTurn }: { index: number; blinking: boolean; onTurn: (index: number) => void }) {
  const ref = useRef<SVGSVGElement>(null)
  const turn = (event: PointerEvent) => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    const x = event.clientX - (box.left + box.width / 2)
    const y = event.clientY - (box.top + box.height / 2)
    // Too close to the axis every tremor would be a turn.
    if (Math.hypot(x, y) < 5) return
    const stop = Math.round((Math.atan2(x, -y) * (180 / Math.PI)) / STOP_DEG + (VIBE_IDS.length - 1) / 2)
    onTurn(Math.max(0, Math.min(VIBE_IDS.length - 1, stop)))
  }
  return (
    <svg
      ref={ref}
      viewBox="-24 -24 48 48"
      aria-hidden
      className="size-13 cursor-grab max-md:row-span-2 md:size-11 touch-none select-none active:cursor-grabbing"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        turn(event)
      }}
      onPointerMove={(event) => {
        if (event.buttons > 0) turn(event)
      }}
    >
      {/* Without a fill the gaps between the lines would not react to the pointer. */}
      <rect x="-24" y="-24" width="48" height="48" fill="transparent" />
      {VIBE_IDS.map((id, i) => (
        <line
          key={id}
          y1="-23"
          y2="-19"
          strokeWidth="2"
          transform={`rotate(${angleOf(i)})`}
          className={i === index ? 'stroke-text' : 'stroke-line'}
        />
      ))}
      <circle r="15" strokeWidth="1.5" className="fill-raised stroke-dim" />
      <g className="transition-transform duration-200 ease-out" style={{ transform: `rotate(${angleOf(index)}deg)` }}>
        <line y1="-14" y2="-5" strokeWidth="4" className={`stroke-text ${blinking ? 'blink' : ''}`} />
      </g>
    </svg>
  )
}
