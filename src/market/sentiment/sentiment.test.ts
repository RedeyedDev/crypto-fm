import { describe, expect, it } from 'vitest'
import { AssetSentimentTracker, combineMood, intensity, tradeImbalance } from './assetSentiment'
import type { AssetTick } from './assetSentiment'
import { DEFAULT_SENTIMENT_CONFIG } from './config'
import { aggregateSentiment } from './marketSentiment'
import { MarketAggregator } from '../normalize/marketAggregator'
import { ASSETS } from '../types'
import type { AssetId } from '../types'
import type { AssetSentiment, BookState, SentimentReading } from './types'

const TICK = 500
const { moodWeights, references } = DEFAULT_SENTIMENT_CONFIG
const REFERENCE = references.live.BTC

const book = (state: BookState = 'none', imbalance: number | null = null) => ({ state, imbalance })

/** Runs a tracker for `seconds` with the same tick; `drift` moves the price by so many bps per second. */
function run(tracker: AssetSentimentTracker, seconds: number, tick: Partial<AssetTick> & { drift?: number; from?: number }) {
  const { drift = 0, from = 100, ...rest } = tick
  let out!: AssetSentiment
  let price = from
  for (let i = 0; i < (seconds * 1000) / TICK; i++) {
    price *= Math.exp((drift * TICK) / 1000 / 1e4)
    out = tracker.tick({ buy: 1_850, sell: 1_850, count: 6, price, stale: false, book: book(), ...rest }, REFERENCE)
  }
  return { out, price }
}

const tracker = () => new AssetSentimentTracker('BTC', DEFAULT_SENTIMENT_CONFIG, TICK)

describe('trade imbalance', () => {
  it('is the signed share of aggressive notional', () => {
    expect(tradeImbalance(300, 100)).toBe(0.5)
    expect(tradeImbalance(0, 100)).toBe(-1)
    expect(tradeImbalance(100, 0)).toBe(1)
    expect(tradeImbalance(100, 100)).toBe(0)
  })

  it('reports missing instead of dividing by zero when nothing was traded', () => {
    expect(tradeImbalance(0, 0)).toBeNull()
  })
})

describe('mood signals', () => {
  it('weighs executed trades 60%, momentum 25% and the book 15%', () => {
    expect(combineMood({ trades: 1, momentum: 0, book: 0 }, moodWeights)).toBeCloseTo(0.6)
    expect(combineMood({ trades: 0, momentum: 1, book: 0 }, moodWeights)).toBeCloseTo(0.25)
    expect(combineMood({ trades: 0, momentum: 0, book: 1 }, moodWeights)).toBeCloseTo(0.15)
  })

  it('redistributes the share of a missing book instead of reading it as neutral', () => {
    expect(combineMood({ trades: 1, momentum: 1, book: null }, moodWeights)).toBeCloseTo(1)
    expect(combineMood({ trades: 1, momentum: 0, book: null }, moodWeights)).toBeCloseTo(0.6 / 0.85)
  })

  it('ignores the book without executed trades', () => {
    expect(combineMood({ trades: null, momentum: 0, book: 1 }, moodWeights)).toBe(0)
    expect(combineMood({ trades: null, momentum: null, book: 1 }, moodWeights)).toBe(0)
  })

  it('accepts other weights', () => {
    expect(combineMood({ trades: 1, momentum: -1, book: null }, { trades: 1, momentum: 1, book: 0 })).toBe(0)
  })

  it('reads the reference as medium intensity and stays in range', () => {
    expect(intensity(10, 10, 0.9)).toBe(0.5)
    expect(intensity(0, 10, 0.9)).toBe(0)
    expect(intensity(NaN, 10, 0.9)).toBe(0)
    expect(intensity(1e9, 10, 0.9)).toBeLessThanOrEqual(1)
    expect(intensity(20, 10, 0.9)).toBeGreaterThan(intensity(11, 10, 0.9))
  })
})

describe('mood and energy of one asset', () => {
  it('turns selling negative and buying positive, within ±100', () => {
    const selling = run(tracker(), 300, { buy: 500, sell: 3_200, drift: -1 }).out.windows.medium
    const buying = run(tracker(), 300, { buy: 3_200, sell: 500, drift: 1 }).out.windows.medium
    expect(selling.mood).toBeLessThan(-60)
    expect(selling.mood).toBeGreaterThanOrEqual(-100)
    expect(buying.mood).toBeCloseTo(-selling.mood, 5)
  })

  it('keeps energy independent of the direction', () => {
    const busy = { count: 60, drift: 0 }
    const sell = run(tracker(), 200, { ...busy, buy: 2_000, sell: 16_000 }).out.windows.medium
    const buy = run(tracker(), 200, { ...busy, buy: 16_000, sell: 2_000 }).out.windows.medium
    const quiet = run(tracker(), 200, { buy: 100, sell: 800, count: 1 }).out.windows.medium
    expect(sell.energy).toBeCloseTo(buy.energy, 5)
    expect(sell.energy).toBeGreaterThan(quiet.energy + 25)
    // The same imbalance feels the same at any volume.
    expect(quiet.mood).toBeCloseTo(sell.mood, 5)
  })

  it('reacts in the fast window first, then in the medium one, then in the slow one', () => {
    const t = tracker()
    const { price } = run(t, 900, { buy: 3_000, sell: 700 })
    const { windows } = run(t, 60, { buy: 700, sell: 3_000, from: price }).out
    expect(windows.fast.mood).toBeLessThan(-30)
    expect(windows.medium.mood).toBeGreaterThan(windows.fast.mood + 20)
    expect(windows.slow.mood).toBeGreaterThan(windows.medium.mood)
    expect(windows.slow.mood).toBeGreaterThan(20)
  })

  it('fades in while a window warms up', () => {
    const t = tracker()
    const early = run(t, 5, { buy: 0 }).out.windows
    expect(early.fast.confidence).toBeCloseTo(1 / 3)
    expect(early.slow.confidence).toBeLessThan(0.05)
    // Nothing is known about the intensity yet, so it starts at normal, not at zero.
    expect(early.slow.energy).toBeGreaterThan(45)
    const later = run(t, 60, { buy: 0 }).out.windows
    expect(later.medium.confidence).toBe(1)
    expect(later.medium.mood).toBeLessThan(early.medium.mood)
  })

  it('survives windows without any trade', () => {
    const { out } = run(tracker(), 60, { buy: 0, sell: 0, count: 0 })
    expect(out.signals.trades).toBeNull()
    expect(out.windows.medium).toMatchObject({ mood: 0, energy: 0 })
  })

  it('holds its last mood while stale and does not read the gap as a price move', () => {
    const t = tracker()
    const before = run(t, 120, { buy: 500, sell: 3_200 }).out
    const during = run(t, 60, { buy: 0, sell: 0, count: 0, stale: true }).out
    expect(during.available).toBe(false)
    expect(during.windows.medium.mood).toBeCloseTo(before.windows.medium.mood, 5)
    // The price is 5% lower when the feed returns, with balanced trades.
    const after = run(t, 1, { from: 95 }).out
    expect(after.available).toBe(true)
    expect(after.signals.momentum).toBeCloseTo(0, 5)
  })

  it('lets the order book support the trades, never lead them', () => {
    const without = run(tracker(), 200, {}).out
    const bids = run(tracker(), 200, { book: book('live', 0.9) }).out
    const asks = run(tracker(), 200, { book: book('live', -0.9) }).out
    expect(without.signals.book).toBeNull()
    expect(bids.windows.medium.mood).toBeGreaterThan(0)
    expect(bids.windows.medium.mood).toBeLessThan(20)
    expect(asks.windows.medium.mood).toBeCloseTo(-bids.windows.medium.mood, 5)
  })

  it.each(['stale', 'syncing', 'unavailable', 'none'] as const)('drops a book that is %s', (state) => {
    const { out } = run(tracker(), 100, { buy: 3_000, sell: 700, book: book(state, -1) })
    expect(out.signals.book).toBeNull()
    expect(out.windows.medium.mood).toBeCloseTo(run(tracker(), 100, { buy: 3_000, sell: 700 }).out.windows.medium.mood, 5)
  })
})

describe('global sentiment', () => {
  const asset = (id: AssetId, mood: number, available = true, energy = 50): AssetSentiment => {
    const reading: SentimentReading = { mood, energy, confidence: 1 }
    return {
      asset: id,
      available,
      windows: { fast: reading, medium: reading, slow: reading },
      signals: { trades: 0, momentum: 0, book: null },
      book: 'none',
    }
  }
  const market = (moods: Partial<Record<AssetId, number>>, stale: AssetId[] = []) =>
    aggregateSentiment(
      Object.fromEntries(ASSETS.map((id) => [id, asset(id, moods[id] ?? 0, !stale.includes(id))])) as Record<AssetId, AssetSentiment>,
      DEFAULT_SENTIMENT_CONFIG,
    )

  it('gives BTC and ETH the largest weights', () => {
    const effect = (id: AssetId) => market({ [id]: 100 }).mood
    expect(effect('BTC')).toBeCloseTo(35)
    expect(effect('BTC')).toBeGreaterThan(effect('ETH'))
    for (const id of ['SOL', 'HYPE', 'DOGE'] as const) expect(effect('ETH')).toBeGreaterThan(effect(id))
  })

  it('leaves out stale assets and shares their weight among the others', () => {
    const { mood, coverage } = market({ BTC: 40, ETH: 40, SOL: 40, HYPE: 40, DOGE: -100 }, ['DOGE'])
    expect(mood).toBeCloseTo(40)
    expect(coverage).toBeCloseTo(0.875)
  })

  it('does not let one small coin speak for the market', () => {
    // Alone among fresh assets, DOGE holds an eighth of the weight and half of that is needed.
    expect(market({ DOGE: -100 }, ['BTC', 'ETH', 'SOL', 'HYPE']).mood).toBeCloseTo(-25)
    expect(Math.abs(market({ DOGE: -100 }).mood)).toBeLessThan(20)
  })

  it('stays finite with no data at all', () => {
    expect(market({}, [...ASSETS])).toMatchObject({ mood: 0, energy: 0, coverage: 0 })
  })
})

describe('sentiment in the aggregator', () => {
  const feed = (aggregator: MarketAggregator, from: number, ticks: number, side: 'buy' | 'sell') => {
    let snapshot = aggregator.tick(from, 'live')
    for (let i = 1; i <= ticks; i++) {
      const now = from + i * TICK
      for (const asset of ASSETS) aggregator.addTrade({ asset, price: 100, size: 20, side, time: now }, now)
      snapshot = aggregator.tick(now, 'live')
    }
    return snapshot
  }

  it('counts aggressive sells as selling pressure', () => {
    expect(feed(new MarketAggregator(), 0, 120, 'sell').sentiment.mood).toBeLessThan(-40)
    expect(feed(new MarketAggregator(), 0, 120, 'buy').sentiment.mood).toBeGreaterThan(40)
  })

  it('marks a silent book as stale and forgets everything on reset', () => {
    const aggregator = new MarketAggregator()
    aggregator.setBook({ asset: 'BTC', state: 'live', imbalance: 0.5 }, 0)
    expect(feed(aggregator, 0, 4, 'buy').sentiment.assets.BTC.book).toBe('live')
    const late = feed(aggregator, 11_000, 2, 'buy').sentiment
    expect(late.assets.BTC.book).toBe('stale')
    expect(late.assets.BTC.signals.book).toBeNull()
    // Hyperliquid updates its book far less often, which does not make it stale.
    aggregator.setBook({ asset: 'HYPE', state: 'live', imbalance: 0.5 }, 12_000)
    expect(feed(aggregator, 32_000, 2, 'buy').sentiment.assets.HYPE.book).toBe('live')
    expect(feed(aggregator, 58_000, 2, 'buy').sentiment.assets.HYPE.book).toBe('stale')
    aggregator.reset()
    const { sentiment } = aggregator.tick(70_000, 'live')
    expect(sentiment.assets.BTC).toMatchObject({ available: false, book: 'none' })
    expect(sentiment.mood).toBe(0)
  })
})
