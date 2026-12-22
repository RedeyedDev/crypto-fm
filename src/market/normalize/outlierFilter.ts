export interface OutlierFilterOptions {
  /** Number of recently accepted prices used as the reference. */
  window: number
  /** Maximum relative distance from the reference median (0.02 = 2%). */
  maxDeviation: number
  /**
   * After this many rejections in a row the new level is accepted as real
   * (a genuine gap, e.g. after a long disconnect) and the reference restarts.
   */
  maxConsecutiveRejects: number
}

export const DEFAULT_OUTLIER_OPTIONS: OutlierFilterOptions = {
  window: 15,
  maxDeviation: 0.02,
  maxConsecutiveRejects: 12,
}

/**
 * Rejects bad prints: non-finite or non-positive values, and prices that jump
 * implausibly far from the median of the most recent accepted trades.
 */
export class PriceOutlierFilter {
  private readonly options: OutlierFilterOptions
  private recent: number[] = []
  private consecutiveRejects = 0
  private rejectedTotal = 0

  constructor(options: Partial<OutlierFilterOptions> = {}) {
    this.options = { ...DEFAULT_OUTLIER_OPTIONS, ...options }
  }

  get rejected(): number {
    return this.rejectedTotal
  }

  accept(price: number, size: number): boolean {
    if (!Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size <= 0) {
      this.rejectedTotal++
      return false
    }
    if (this.recent.length > 0) {
      const reference = median(this.recent)
      if (Math.abs(price / reference - 1) > this.options.maxDeviation) {
        this.consecutiveRejects++
        if (this.consecutiveRejects < this.options.maxConsecutiveRejects) {
          this.rejectedTotal++
          return false
        }
        // The "outliers" are consistent: treat them as the new price level.
        this.recent = []
      }
    }
    this.consecutiveRejects = 0
    this.recent.push(price)
    if (this.recent.length > this.options.window) this.recent.shift()
    return true
  }

  reset(): void {
    this.recent = []
    this.consecutiveRejects = 0
    this.rejectedTotal = 0
  }
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
