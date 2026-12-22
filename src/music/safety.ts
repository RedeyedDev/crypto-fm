import { clamp, finiteOr, slewLimit } from '../lib/math'

/**
 * Hard musical limits. Whatever the market does and whatever a preset says,
 * tempo and note velocities stay inside these bounds. (Output level limits live
 * with the mixer in `audio/mixer.ts`.)
 */

export const BPM_ABSOLUTE_MIN = 40
export const BPM_ABSOLUTE_MAX = 160

/** Fastest tempo drift the market may cause, in BPM per second. */
export const BPM_AUTO_SLEW_PER_SEC = 1
/** Tempo changes made by hand are quicker but still glide. */
export const BPM_MANUAL_SLEW_PER_SEC = 6

/** Clamps a tempo to the preset range and the absolute limits. */
export function clampBpm(bpm: number, range: readonly [number, number]): number {
  const min = Math.max(BPM_ABSOLUTE_MIN, Math.min(range[0], range[1]))
  const max = Math.min(BPM_ABSOLUTE_MAX, Math.max(range[0], range[1]))
  return clamp(finiteOr(bpm, min), min, max)
}

/** One smoothing step of the tempo towards `target`, never faster than `slewPerSec`. */
export function nextBpm(
  current: number,
  target: number,
  range: readonly [number, number],
  dtMs: number,
  slewPerSec: number,
): number {
  const maxDelta = Math.max(0, (slewPerSec * dtMs) / 1000)
  return clampBpm(slewLimit(clampBpm(current, range), clampBpm(target, range), maxDelta), range)
}

export function clampVelocity(velocity: number): number {
  return clamp(finiteOr(velocity, 0), 0, 1)
}
