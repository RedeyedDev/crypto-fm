import type { BookLevel } from '../normalize/bookImbalance'

/** One incremental update: levels carry absolute sizes, 0 removes the level. */
export interface DepthUpdate {
  /** First and last update ID contained in this event. */
  first: number
  last: number
  bids: readonly BookLevel[]
  asks: readonly BookLevel[]
}

export interface DepthSnapshot {
  lastUpdateId: number
  bids: readonly BookLevel[]
  asks: readonly BookLevel[]
}

/** More buffered events than this mean that no snapshot is ever going to match. */
const MAX_BUFFER = 1_000

/**
 * A local copy of a Binance order book, kept in sync as the exchange prescribes:
 * buffer updates, load a snapshot, drop what the snapshot already contains, then
 * apply every update in sequence. A missing update makes the copy worthless.
 */
export class LocalOrderBook {
  readonly bids = new Map<number, number>()
  readonly asks = new Map<number, number>()
  private buffer: DepthUpdate[] = []
  private updateId: number | null = null
  /** Prices outside the snapshot are unknown, not empty, so updates there are ignored. */
  private low = 0
  private high = Infinity

  get synced(): boolean {
    return this.updateId !== null
  }

  reset(): void {
    this.bids.clear()
    this.asks.clear()
    this.buffer = []
    this.updateId = null
  }

  /** `gap` means that updates were lost: reset and start over. */
  apply(update: DepthUpdate): 'buffered' | 'applied' | 'ignored' | 'gap' {
    if (this.updateId === null) {
      const previous = this.buffer[this.buffer.length - 1]
      if (previous && update.first > previous.last + 1) return 'gap'
      if (this.buffer.length >= MAX_BUFFER) return 'gap'
      this.buffer.push(update)
      return 'buffered'
    }
    if (update.last <= this.updateId) return 'ignored'
    if (update.first > this.updateId + 1) return 'gap'
    for (const [price, size] of update.bids) this.set(this.bids, price, size)
    for (const [price, size] of update.asks) this.set(this.asks, price, size)
    this.updateId = update.last
    return 'applied'
  }

  /** Returns false when the snapshot is older than the buffered updates and must be loaded again. */
  load(snapshot: DepthSnapshot): boolean {
    const pending = this.buffer
    if (pending.length > 0 && snapshot.lastUpdateId < pending[0].first - 1) return false
    this.reset()
    this.low = Math.min(...snapshot.bids.map(([price]) => price))
    this.high = Math.max(...snapshot.asks.map(([price]) => price))
    for (const [price, size] of snapshot.bids) this.set(this.bids, price, size)
    for (const [price, size] of snapshot.asks) this.set(this.asks, price, size)
    this.updateId = snapshot.lastUpdateId
    for (const update of pending) {
      if (this.apply(update) === 'gap') {
        this.reset()
        return false
      }
    }
    return true
  }

  /** True while the snapshot still reaches `bandBps` to both sides of `mid`. */
  covers(mid: number, bandBps: number): boolean {
    return this.low <= mid * (1 - bandBps / 1e4) && this.high >= mid * (1 + bandBps / 1e4)
  }

  private set(side: Map<number, number>, price: number, size: number): void {
    if (price < this.low || price > this.high) return
    if (size > 0) side.set(price, size)
    else side.delete(price)
  }
}
