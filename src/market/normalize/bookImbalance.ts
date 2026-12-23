import { clamp } from '../../lib/math'

/** Price and size of one level. */
export type BookLevel = readonly [price: number, size: number]

export interface BookImbalanceOptions {
  /** Distance from the mid price that is looked at, in basis points. The same for every asset. */
  bandBps: number
  /** Levels are grouped into bins of this width, so the tick size of a market does not matter. */
  binBps: number
  /** Distance at which the weight of an order has fallen to 37%. */
  decayBps: number
  /** No bin counts for more than this many times the median bin: a liquidity wall is one opinion. */
  wallFactor: number
}

export const DEFAULT_BOOK_OPTIONS: BookImbalanceOptions = { bandBps: 25, binBps: 2.5, decayBps: 8, wallFactor: 3 }

export function midPrice(bids: Iterable<BookLevel>, asks: Iterable<BookLevel>): number | null {
  let bid = -Infinity
  let ask = Infinity
  for (const [price, size] of bids) if (size > 0 && price > bid) bid = price
  for (const [price, size] of asks) if (size > 0 && price < ask) ask = price
  // An empty side or a crossed book is not a book.
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || bid >= ask) return null
  return (bid + ask) / 2
}

/** Displayed bids against asks around the mid price, -1 (only asks) to 1 (only bids). Null for an unusable book. */
export function bookImbalance(
  bids: Iterable<BookLevel>,
  asks: Iterable<BookLevel>,
  options: BookImbalanceOptions = DEFAULT_BOOK_OPTIONS,
): number | null {
  const mid = midPrice(bids, asks)
  if (mid === null) return null
  const { bandBps, binBps, decayBps, wallFactor } = options
  const count = Math.max(1, Math.round(bandBps / binBps))
  const collect = (levels: Iterable<BookLevel>): number[] => {
    const bins = new Array<number>(count).fill(0)
    for (const [price, size] of levels) {
      const bin = Math.floor((Math.abs(price / mid - 1) * 1e4) / binBps)
      if (size > 0 && bin < count) bins[bin] += price * size
    }
    return bins
  }
  const bidBins = collect(bids)
  const askBins = collect(asks)
  const filled = [...bidBins, ...askBins].filter((v) => v > 0).sort((a, b) => a - b)
  if (filled.length === 0) return null
  const cap = filled[(filled.length - 1) >> 1] * wallFactor
  const weigh = (bins: number[]) =>
    bins.reduce((sum, notional, i) => sum + Math.min(notional, cap) * Math.exp((-(i + 0.5) * binBps) / decayBps), 0)
  const bid = weigh(bidBins)
  const ask = weigh(askBins)
  return clamp((bid - ask) / (bid + ask), -1, 1)
}
