/** Small numeric helpers shared by the market, music and audio layers. */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1)
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Exponential interpolation, used for perceptually even frequency sweeps. */
export function expLerp(a: number, b: number, t: number): number {
  return a * Math.pow(b / a, t)
}

/** EMA coefficient for a step of `dtMs` and a time constant of `tauMs`. */
export function emaAlpha(dtMs: number, tauMs: number): number {
  if (tauMs <= 0) return 1
  return 1 - Math.exp(-dtMs / tauMs)
}

/** Moves `current` towards `target` by at most `maxDelta`. */
export function slewLimit(current: number, target: number, maxDelta: number): number {
  const delta = clamp(target - current, -maxDelta, maxDelta)
  return current + delta
}

/** Replaces NaN / Infinity with a fallback so bad input can never reach audio parameters. */
export function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}
