import { useId, useRef } from 'react'
import { clamp } from '../lib/math'
import { useStation } from '../store/station'
import { useStationController } from './stationContext'
import { prefersReducedMotion, useFrameLoop } from './useFrameLoop'

/** Letterforms of public/crypto-fm-wave.svg: horizontal offset and outline. */
const GLYPHS: readonly (readonly [number, string])[] = [
  [0, 'M54 0H70C104 0 124 21 124 54V94H75V51Q75 40 62 40Q49 40 49 51V169Q49 180 62 180Q75 180 75 169V126H124V166C124 199 104 220 70 220H54C20 220 0 199 0 166V54C0 21 20 0 54 0Z'],
  [132, 'M0 0H70C105 0 124 19 124 52V79C124 102 113 116 96 122L132 220H78L49 136V220H0ZM49 41V95H62Q75 95 75 82V54Q75 41 62 41Z'],
  [270, 'M0 0H52L64 78L76 0H128L89 134V220H39V134Z'],
  [405, 'M0 0H70C104 0 124 20 124 53V92C124 125 104 143 70 143H49V220H0ZM49 41V103H62Q75 103 75 90V54Q75 41 62 41Z'],
  [535, 'M0 0H116V45H83V220H33V45H0Z'],
  [658, 'M54 0H70C104 0 124 21 124 54V166C124 199 104 220 70 220H54C20 220 0 199 0 166V54C0 21 20 0 54 0ZM49 51V169Q49 180 62 180Q75 180 75 169V51Q75 40 62 40Q49 40 49 51Z'],
  [831, 'M0 0H105V44H50V99H99V142H50V220H0Z'],
  [944, 'M0 0H52L73 91L94 0H146V220H101V98L83 165H63L45 98V220H0Z'],
]

/** The resting wave of the supplied file, shown when reduced motion is requested. */
const STATIC_WAVE =
  'M-10 112 C30 112 58 86 99 100 S166 132 212 111 S285 92 325 110 S390 129 434 108 S499 92 542 108 S611 132 652 110 S717 86 758 108 S822 130 864 109 S933 92 980 110 S1053 138 1100 108'

const WIDTH = 1090
const MIDDLE = 110
const POINTS = 72
/** The supplied animation moves 440 units in 4 s; the crests are 220 units apart. */
const FLOW_PER_SEC = 110
const CREST = 220
const MAX_SWING = 62

/**
 * The Crypto FM wordmark. The wave cut through the letters flows as in the
 * supplied animation while the station is idle and follows the actual audio
 * signal while it plays. The lime cursor marks the beat. At header size (`small`)
 * the wave stays calm and the cursor steady, so the word remains readable.
 */
export function Logo({ className, small = false }: { className?: string; small?: boolean }) {
  const { engine } = useStationController()
  const maskId = `cf-wave-${useId().replace(/[^\w-]/g, '')}`
  const wave = useRef<SVGPathElement>(null)
  const cursor = useRef<SVGRectElement>(null)
  /** 0 = idle flow, 1 = audio. Eased, so Play and Stop bend the wave instead of cutting it. */
  const live = useRef(0)
  const shape = useRef<Float32Array>(new Float32Array(POINTS + 1))

  useFrameLoop(() => {
    if (!wave.current || prefersReducedMotion()) return
    const { playback, step } = useStation.getState()
    const playing = playback === 'playing'
    live.current += ((playing ? 1 : 0) - live.current) * 0.06
    const signal = playing ? engine.readWaveform() : null
    const offset = (performance.now() / 1000) * FLOW_PER_SEC

    let d = ''
    for (let i = 0; i <= POINTS; i++) {
      const x = -10 + (i / POINTS) * (WIDTH + 20)
      const sample = signal ? signal[Math.floor((i / POINTS) * (signal.length - 1))] : 0
      shape.current[i] += (sample - shape.current[i]) * 0.35
      const flow = Math.sin(((x - offset) / CREST) * 2 * Math.PI) * (20 - 8 * live.current)
      const swing = clamp(flow - shape.current[i] * (small ? 25 : 90) * live.current, -MAX_SWING, MAX_SWING)
      d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${(MIDDLE + swing).toFixed(1)}`
    }
    wave.current.setAttribute('d', d)
    if (cursor.current) cursor.current.style.opacity = !small && playing && step >= 0 && step % 4 >= 2 ? '0.35' : '1'
  })

  return (
    <svg viewBox="-2 -2 1094 224" role="img" aria-label="Crypto FM" className={className}>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="-4" y="-4" width="1110" height="228">
        <rect x="-4" y="-4" width="1110" height="228" fill="white" />
        <path ref={wave} d={STATIC_WAVE} fill="none" stroke="black" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
      </mask>
      <g mask={`url(#${maskId})`}>
        {GLYPHS.map(([x, d]) => (
          <path key={x} transform={`translate(${x} 0)`} d={d} fillRule="evenodd" className="fill-text" />
        ))}
        <rect ref={cursor} x="801" y="23" width="13" height="174" className="fill-acid" />
      </g>
    </svg>
  )
}
