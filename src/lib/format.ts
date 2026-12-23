/** Number formatting shared by the UI and the event log. */

const sign = (value: number): string => (value > 0 ? '+' : value < 0 ? '−' : '')

/** Basis points with an explicit sign, e.g. "+3.2 bps". */
export function formatBps(value: number, signed = true): string {
  const magnitude = Math.abs(value)
  const digits = magnitude >= 100 ? 0 : 1
  return `${signed ? sign(value) : ''}${magnitude.toFixed(digits)} bps`
}

/** Signed percentage of a -1..1 ratio, e.g. "+12%". */
export function formatRatio(value: number): string {
  return `${sign(value)}${Math.round(Math.abs(value) * 100)}%`
}

/** Mood with an explicit sign, e.g. "−42". */
export function formatMood(value: number): string {
  const rounded = Math.round(value)
  return `${sign(rounded)}${Math.abs(rounded)}`
}

/** Compact dollar amount, e.g. "$1.24M". */
export function formatUsd(value: number): string {
  const magnitude = Math.abs(value)
  if (magnitude >= 1e9) return `$${(value / 1e9).toFixed(2)}B`
  if (magnitude >= 1e6) return `$${(value / 1e6).toFixed(2)}M`
  if (magnitude >= 1e3) return `$${(value / 1e3).toFixed(1)}k`
  return `$${value.toFixed(0)}`
}

/** Price with a precision that suits its magnitude. */
export function formatPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const magnitude = Math.abs(value)
  const digits = magnitude >= 1000 ? 2 : magnitude >= 10 ? 3 : magnitude >= 1 ? 4 : 5
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function formatHz(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} kHz` : `${Math.round(value)} Hz`
}

export function formatRate(value: number): string {
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)}/s`
}

/** mm:ss from milliseconds. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Wall-clock time as HH:MM:SS. */
export function formatClock(time: number): string {
  const d = new Date(time)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
