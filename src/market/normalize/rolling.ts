import { clamp, clamp01 } from '../../lib/math'

/** Fixed-capacity ring buffer of numbers. */
export class RollingWindow {
  readonly capacity: number
  private readonly buffer: Float64Array
  private head = 0
  private count = 0

  constructor(capacity: number) {
    this.capacity = capacity
    this.buffer = new Float64Array(capacity)
  }

  get length(): number {
    return this.count
  }

  push(value: number): void {
    this.buffer[this.head] = value
    this.head = (this.head + 1) % this.capacity
    if (this.count < this.capacity) this.count++
  }

  /** Value `back` positions before the newest one (0 = newest). */
  fromEnd(back: number): number | undefined {
    if (back < 0 || back >= this.count) return undefined
    return this.buffer[(this.head - 1 - back + this.capacity * 2) % this.capacity]
  }

  /** Sum of the newest `n` values (all values when `n` is omitted). */
  sum(n: number = this.count): number {
    const take = Math.min(n, this.count)
    let total = 0
    for (let i = 0; i < take; i++) total += this.buffer[(this.head - 1 - i + this.capacity * 2) % this.capacity]
    return total
  }

  mean(): number {
    return this.count === 0 ? 0 : this.sum() / this.count
  }

  /** Population standard deviation. */
  std(): number {
    if (this.count < 2) return 0
    const mean = this.mean()
    let acc = 0
    for (let i = 0; i < this.count; i++) {
      const d = this.buffer[i] - mean
      acc += d * d
    }
    return Math.sqrt(acc / this.count)
  }

  /** Root mean square (deviation from zero, not from the mean). */
  rms(): number {
    if (this.count === 0) return 0
    let acc = 0
    for (let i = 0; i < this.count; i++) acc += this.buffer[i] * this.buffer[i]
    return Math.sqrt(acc / this.count)
  }

  /** Values from oldest to newest. */
  toArray(): number[] {
    const out: number[] = []
    for (let i = this.count - 1; i >= 0; i--) out.push(this.fromEnd(i) as number)
    return out
  }

  clear(): void {
    this.head = 0
    this.count = 0
  }
}

export interface NormalizerOptions {
  /** Number of samples the rolling baseline remembers. */
  capacity: number
  /** Samples needed before the output is fully trusted; it fades in from neutral until then. */
  warmup: number
}

/**
 * Rolling normalization: each metric is compared with its own recent history, so
 * a quiet coin and a busy coin both use the full musical range.
 *
 * The current sample is scored against the history *before* it is added, so a
 * spike is not diluted by itself.
 */
export class RollingNormalizer {
  private readonly history: RollingWindow
  private readonly warmup: number

  constructor(options: NormalizerOptions) {
    this.history = new RollingWindow(options.capacity)
    this.warmup = Math.max(1, options.warmup)
  }

  /**
   * Unsigned metric → [0, 1]. 0.5 is the rolling mean; one standard deviation
   * above it lands near 0.73, three near 0.95 (tanh soft clip, never overshoots).
   */
  unsigned(value: number): number {
    if (!Number.isFinite(value)) return 0.5
    const confidence = this.confidence()
    const std = this.history.std()
    const mean = this.history.mean()
    this.history.push(value)
    // A flat baseline carries no scale information: stay neutral instead of dividing by ~0.
    const floor = Math.abs(mean) * 1e-6 + 1e-12
    if (std <= floor) return 0.5
    const z = (value - mean) / std
    return clamp01(0.5 + 0.5 * Math.tanh(z / 2) * confidence)
  }

  /**
   * Signed metric → [-1, 1]. The sign is preserved and the scale is the rolling
   * RMS, so a move of typical size lands near ±0.58.
   */
  signed(value: number): number {
    if (!Number.isFinite(value)) return 0
    const confidence = this.confidence()
    const rms = this.history.rms()
    this.history.push(value)
    if (rms <= 1e-12) return 0
    return clamp(Math.tanh(value / (1.5 * rms)) * confidence, -1, 1)
  }

  get samples(): number {
    return this.history.length
  }

  reset(): void {
    this.history.clear()
  }

  private confidence(): number {
    return clamp01(this.history.length / this.warmup)
  }
}
