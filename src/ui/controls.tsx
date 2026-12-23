import type { CSSProperties, ReactNode } from 'react'

interface FaderProps {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  /** Spoken and hover value, e.g. "80%". */
  valueText: string
  tone?: string
  className?: string
  onChange: (value: number) => void
}

export function Fader({ label, value, min = 0, max = 1, step = 0.01, valueText, tone, className, onChange }: FaderProps) {
  const fill = `${((value - min) / (max - min)) * 100}%`
  return (
    <input
      type="range"
      className={`fader ${className ?? ''}`}
      style={{ '--fill': fill, ...(tone ? { '--tone': tone } : {}) } as CSSProperties}
      aria-label={label}
      aria-valuetext={valueText}
      title={`${label}: ${valueText}`}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
}

/** A market input level. Signed metrics grow from the centre, unsigned ones from the left. */
export function InputBar({ value, signed }: { value: number; signed: boolean }) {
  const v = Math.max(signed ? -1 : 0, Math.min(1, value))
  const width = signed ? Math.abs(v) * 50 : v * 100
  const left = signed ? (v < 0 ? 50 - width : 50) : 0
  return (
    <div className="relative h-1.5 bg-raised" aria-hidden>
      <div className="absolute inset-y-0 bg-market" style={{ left: `${left}%`, width: `${width}%` }} />
      {signed && <div className="absolute -inset-y-0.5 left-1/2 w-px bg-dim" />}
    </div>
  )
}

/** Marks every button that puts a file on the listener's disk. */
export function DownloadIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 12" className={`shrink-0 fill-none stroke-current ${className ?? ''}`} strokeWidth="2" aria-hidden>
      <path d="M6 0v8M2.5 4.500 6 8l3.500-3.500M0 11h12" />
    </svg>
  )
}

interface ToggleProps {
  pressed: boolean
  label: string
  children: ReactNode
  /** Classes for the pressed state. */
  on?: string
  className?: string
  onClick: () => void
}

export function Toggle({ pressed, label, children, on = 'bg-text text-ink border-text', className, onClick }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`border transition-colors ${pressed ? on : 'border-line text-dim hover:border-dim hover:text-text'} ${className ?? ''}`}
    >
      {children}
    </button>
  )
}

export function Select<T extends string | number>(props: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const { label, value, options, onChange } = props
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => {
        const next = options.find((o) => String(o.value) === event.target.value)
        if (next) onChange(next.value)
      }}
      className="h-11 min-w-0 border border-line bg-panel px-2 text-text hover:border-dim"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
