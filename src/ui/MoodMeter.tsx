import { formatMood } from '../lib/format'
import { EMOTION_BOUNDARIES, EMOTION_LABELS } from '../music/mood/emotions'
import { useStation } from '../store/station'
import { moodColor } from './palette'
import { useHeardMood } from './useMood'

const ENERGY_SLABS = 12

/** The feeling of the market in one glance: its name, where it stands between selling and buying, and how intense it is. */
export function MoodMeter({ className }: { className?: string }) {
  const mood = useHeardMood()
  const simulated = useStation((s) => s.mode === 'simulation')
  if (!mood) return null
  const { status, next } = mood
  const note =
    status === 'stale'
      ? 'Waiting for trades'
      : status === 'warming'
        ? 'Getting to know the market'
        : next?.decided
          ? `Turning to ${EMOTION_LABELS[next.emotion]}`
          : status === 'override'
            ? 'Set by hand'
            : simulated
              ? 'Simulated mood'
              : 'Market mood'
  const amber = status === 'stale' || status === 'override' || (simulated && note === 'Simulated mood')
  const score = formatMood(mood.mood)
  return (
    <div role="group" aria-label="Market mood" className={className}>
      <div className="flex items-baseline justify-between gap-3">
        <p key={mood.emotion} data-testid="mood-state" className="cond arrive text-3xl">
          {EMOTION_LABELS[mood.emotion]}
        </p>
        <p className="fig" aria-label={`Mood ${score}, from −100 selling to +100 buying`} data-testid="mood-score">
          {score}
        </p>
      </div>
      <MoodScale mood={mood.mood} className="mt-1.5" />
      <div className="mt-2 flex items-center gap-3">
        <span className="text-xs text-dim">Energy</span>
        <EnergySlabs energy={mood.energy} />
      </div>
      <p className={`mt-1.5 text-xs ${amber ? 'text-warn' : 'text-dim'}`}>{note}</p>
    </div>
  )
}

/** Selling on the left, buying on the right, with a tick wherever one state ends and the next begins. */
export function MoodScale({ mood, className }: { mood: number; className?: string }) {
  const position = 50 + mood / 2
  return (
    <div className={`relative h-3 ${className ?? ''}`} aria-hidden>
      <div className="absolute inset-x-0 top-1.5 h-px bg-line" />
      {EMOTION_BOUNDARIES.map((boundary) => (
        <div key={boundary} className="absolute top-0.5 h-2 w-px bg-line" style={{ left: `${50 + boundary / 2}%` }} />
      ))}
      <div className="absolute inset-y-0 left-1/2 w-px bg-dim" />
      <div
        className="absolute top-1 h-1 transition-[left,width,background-color] duration-1000 ease-out"
        style={{
          left: `${Math.min(50, position)}%`,
          width: `${Math.abs(position - 50)}%`,
          backgroundColor: moodColor(mood),
        }}
      />
      <div
        className="absolute inset-y-0 w-[5px] -translate-x-1/2 transition-[left,background-color] duration-1000 ease-out"
        style={{ left: `${position}%`, backgroundColor: moodColor(mood) }}
      />
    </div>
  )
}

function EnergySlabs({ energy }: { energy: number }) {
  const lit = Math.round((energy / 100) * ENERGY_SLABS)
  return (
    <div
      role="meter"
      aria-label="Market energy"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(energy)}
      data-testid="mood-energy"
      className="flex h-3 flex-1 items-end gap-0.5"
    >
      {Array.from({ length: ENERGY_SLABS }, (_, i) => (
        <span
          key={i}
          className={`flex-1 transition-colors duration-700 ${i < lit ? 'bg-text' : 'bg-line'}`}
          style={{ height: `${35 + (65 * (i + 1)) / ENERGY_SLABS}%` }}
        />
      ))}
    </div>
  )
}
