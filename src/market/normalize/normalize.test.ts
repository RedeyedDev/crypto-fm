import { describe, expect, it } from 'vitest'
import type { Trade } from '../types'
import { AssetAggregator, DEFAULT_AGGREGATOR_CONFIG } from './assetAggregator'
import { MarketAggregator } from './marketAggregator'
import { PriceOutlierFilter, median } from './outlierFilter'
import { RollingNormalizer, RollingWindow } from './rolling'

const TICK = DEFAULT_AGGREGATOR_CONFIG.tickMs

function trade(price: number, size = 1, side: Trade['side'] = 'buy', asset: Trade['asset'] = 'BTC'): Trade {
  return { asset, price, size, side, time: 0 }
}

describe('RollingWindow', () => {
  it('keeps only the newest values once full', () => {
    const w = new RollingWindow(3)
    for (const v of [1, 2, 3, 4, 5]) w.push(v)
    expect(w.toArray()).toEqual([3, 4, 5])
    expect(w.fromEnd(0)).toBe(5)
    expect(w.fromEnd(2)).toBe(3)
    expect(w.fromEnd(3)).toBeUndefined()
    expect(w.sum()).toBe(12)
    expect(w.sum(2)).toBe(9)
  })

  it('computes mean, standard deviation and RMS', () => {
    const w = new RollingWindow(8)
    for (const v of [2, 4, 4, 4, 5, 5, 7, 9]) w.push(v)
    expect(w.mean()).toBe(5)
    expect(w.std()).toBeCloseTo(2, 10)
    expect(w.rms()).toBeCloseTo(Math.sqrt(29), 10)
  })
})

describe('RollingNormalizer', () => {
  const options = { capacity: 200, warmup: 10 }

  it('maps a typical value to the middle and stays inside [0, 1]', () => {
    const n = new RollingNormalizer(options)
    let last = 0
    for (let i = 0; i < 100; i++) last = n.unsigned(10 + (i % 2 === 0 ? 1 : -1))
    expect(n.unsigned(10)).toBeCloseTo(0.5, 2)
    expect(last).toBeGreaterThan(0)
    expect(last).toBeLessThan(1)
  })

  it('pushes spikes towards 1 and lulls towards 0 without ever leaving the range', () => {
    const n = new RollingNormalizer(options)
    for (let i = 0; i < 100; i++) n.unsigned(10 + (i % 2 === 0 ? 1 : -1))
    const spike = n.unsigned(1e9)
    expect(spike).toBeGreaterThan(0.95)
    expect(spike).toBeLessThanOrEqual(1)

    const m = new RollingNormalizer(options)
    for (let i = 0; i < 100; i++) m.unsigned(10 + (i % 2 === 0 ? 1 : -1))
    const lull = m.unsigned(-1e9)
    expect(lull).toBeLessThan(0.05)
    expect(lull).toBeGreaterThanOrEqual(0)
  })

  it('adapts to the scale of each series (rolling baseline)', () => {
    const small = new RollingNormalizer(options)
    const large = new RollingNormalizer(options)
    for (let i = 0; i < 100; i++) {
      const wiggle = i % 2 === 0 ? 1 : -1
      small.unsigned(10 + wiggle)
      large.unsigned(10_000 + wiggle * 1000)
    }
    // "Two standard deviations above the mean" reads the same on both scales.
    expect(small.unsigned(12)).toBeCloseTo(large.unsigned(12_000), 5)
  })

  it('stays neutral on a flat baseline and for invalid input', () => {
    const n = new RollingNormalizer(options)
    for (let i = 0; i < 50; i++) expect(n.unsigned(7)).toBe(0.5)
    expect(n.unsigned(NaN)).toBe(0.5)
    expect(n.signed(Infinity)).toBe(0)
  })

  it('fades in from neutral during warm-up', () => {
    const n = new RollingNormalizer({ capacity: 200, warmup: 20 })
    n.unsigned(1)
    n.unsigned(2)
    const early = n.unsigned(100)
    for (let i = 0; i < 40; i++) n.unsigned(1 + (i % 2))
    const late = n.unsigned(100)
    expect(early).toBeLessThan(0.6)
    expect(late).toBeGreaterThan(0.9)
  })

  it('preserves the sign of signed metrics and bounds them to [-1, 1]', () => {
    const n = new RollingNormalizer(options)
    for (let i = 0; i < 100; i++) n.signed(i % 2 === 0 ? 2 : -2)
    expect(n.signed(2)).toBeGreaterThan(0.4)
    expect(n.signed(-2)).toBeLessThan(-0.4)
    expect(n.signed(1e9)).toBeLessThanOrEqual(1)
    expect(n.signed(-1e9)).toBeGreaterThanOrEqual(-1)
  })
})

describe('PriceOutlierFilter', () => {
  it('rejects invalid prints', () => {
    const f = new PriceOutlierFilter()
    expect(f.accept(NaN, 1)).toBe(false)
    expect(f.accept(100, 0)).toBe(false)
    expect(f.accept(-5, 1)).toBe(false)
    expect(f.accept(100, Infinity)).toBe(false)
    expect(f.rejected).toBe(4)
  })

  it('rejects an isolated jump but follows a gradual move', () => {
    const f = new PriceOutlierFilter()
    for (let i = 0; i < 10; i++) expect(f.accept(100 + i * 0.01, 1)).toBe(true)
    expect(f.accept(150, 1)).toBe(false)
    expect(f.accept(100.1, 1)).toBe(true)
    // +5% in small steps is a real move, not an outlier.
    let price = 100.1
    for (let i = 0; i < 100; i++) {
      price *= 1.0005
      expect(f.accept(price, 1)).toBe(true)
    }
  })

  it('accepts a new price level once the "outliers" keep coming', () => {
    const f = new PriceOutlierFilter({ maxConsecutiveRejects: 5 })
    for (let i = 0; i < 10; i++) f.accept(100, 1)
    const results = Array.from({ length: 6 }, () => f.accept(120, 1))
    expect(results).toEqual([false, false, false, false, true, true])
    expect(f.accept(100, 1)).toBe(false)
  })

  it('computes medians', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
})

describe('AssetAggregator', () => {
  it('derives volume, trade frequency and imbalance from the trade flow', () => {
    const a = new AssetAggregator('BTC')
    let now = 0
    // Every tick: 3 buys and 1 sell of 1 unit at 100.
    for (let i = 0; i < 20; i++) {
      for (let k = 0; k < 3; k++) a.addTrade(trade(100, 1, 'buy'), now)
      a.addTrade(trade(100, 1, 'sell'), now)
      now += TICK
      a.tick(now)
    }
    const m = a.tick(now + TICK)
    const perSecond = 1000 / TICK
    // The newest bucket of the 10 s window is empty, hence 19/20 of the steady rate.
    expect(m.raw.volumePerSec).toBeCloseTo(400 * perSecond * (19 / 20), 6)
    expect(m.raw.tradesPerSec).toBeCloseTo(4 * perSecond * (19 / 20), 6)
    expect(m.raw.imbalance).toBeCloseTo(0.5, 6)
    expect(m.price).toBe(100)
    expect(m.stale).toBe(false)
  })

  it('reports positive momentum and price change in an uptrend, negative in a downtrend', () => {
    const run = (drift: number) => {
      const a = new AssetAggregator('ETH')
      let now = 0
      let price = 2000
      let last = a.tick(now)
      for (let i = 0; i < 120; i++) {
        price *= 1 + drift
        a.addTrade(trade(price, 1, 'buy', 'ETH'), now)
        now += TICK
        last = a.tick(now)
      }
      return last
    }
    const up = run(0.0002)
    const down = run(-0.0002)
    expect(up.raw.momentumBps).toBeGreaterThan(0)
    expect(up.raw.priceChangeBps).toBeGreaterThan(0)
    expect(down.raw.momentumBps).toBeLessThan(0)
    expect(down.raw.priceChangeBps).toBeLessThan(0)
  })

  it('keeps normalized metrics inside their ranges under extreme input', () => {
    const a = new AssetAggregator('SOL')
    let now = 0
    for (let i = 0; i < 200; i++) {
      const burst = i % 50 === 49 ? 5000 : 1
      for (let k = 0; k < burst; k++) a.addTrade(trade(150 * (1 + (k % 7) * 1e-4), 1000, k % 3 ? 'buy' : 'sell', 'SOL'), now)
      now += TICK
      const m = a.tick(now)
      for (const key of ['volatility', 'volume', 'frequency', 'activity'] as const) {
        expect(m.norm[key]).toBeGreaterThanOrEqual(0)
        expect(m.norm[key]).toBeLessThanOrEqual(1)
      }
      for (const key of ['priceChange', 'momentum', 'imbalance'] as const) {
        expect(Math.abs(m.norm[key])).toBeLessThanOrEqual(1)
      }
    }
  })

  it('ignores outlier prints when tracking the price', () => {
    const a = new AssetAggregator('BTC')
    for (let i = 0; i < 10; i++) a.addTrade(trade(60_000), i)
    expect(a.addTrade(trade(90_000), 11)).toBe(false)
    const m = a.tick(TICK)
    expect(m.price).toBe(60_000)
    expect(m.rejected).toBe(1)
  })

  it('smooths normalized values instead of jumping', () => {
    const a = new AssetAggregator('DOGE')
    let now = 0
    for (let i = 0; i < 100; i++) {
      for (let k = 0; k < 2 + (i % 2); k++) a.addTrade(trade(0.15, 1000, 'buy', 'DOGE'), now)
      now += TICK
      a.tick(now)
    }
    const before = a.tick((now += TICK)).norm.frequency
    for (let k = 0; k < 500; k++) a.addTrade(trade(0.15, 1000, 'buy', 'DOGE'), now)
    const after = a.tick((now += TICK)).norm.frequency
    expect(after).toBeGreaterThan(before)
    // One tick moves the output by at most the EMA step, not all the way to 1.
    expect(after - before).toBeLessThan(0.3)
  })
})

describe('stale market data', () => {
  it('starts stale and neutral before any trade arrives', () => {
    const m = new AssetAggregator('HYPE').tick(0)
    expect(m.stale).toBe(true)
    expect(m.price).toBeNull()
    expect(m.lastTradeAt).toBeNull()
  })

  it('flags an asset as stale after the threshold and fades its activity to zero', () => {
    const a = new AssetAggregator('BTC')
    let now = 0
    for (let i = 0; i < 60; i++) {
      for (let k = 0; k < 5; k++) a.addTrade(trade(60_000 + i), now)
      now += TICK
      a.tick(now)
    }
    const lastTradeAt = now - TICK
    let m = a.tick((now += TICK))
    expect(m.stale).toBe(false)

    // Silence: still fresh just inside the threshold …
    while (now - lastTradeAt <= DEFAULT_AGGREGATOR_CONFIG.staleAfterMs) {
      expect(m.stale).toBe(false)
      m = a.tick((now += TICK))
    }
    // … and stale right after it.
    expect(m.stale).toBe(true)
    expect(m.lastTradeAt).toBe(lastTradeAt)
    expect(m.price).toBe(60_059)

    for (let i = 0; i < 40; i++) m = a.tick((now += TICK))
    expect(m.norm.activity).toBeLessThan(0.01)
    expect(m.norm.volume).toBeLessThan(0.01)
    expect(m.norm.momentum).toBeCloseTo(0, 2)
  })

  it('recovers as soon as trades resume', () => {
    const a = new AssetAggregator('BTC')
    a.addTrade(trade(60_000), 0)
    let now = 0
    let m = a.tick(now)
    for (let i = 0; i < 80; i++) m = a.tick((now += TICK))
    expect(m.stale).toBe(true)
    a.addTrade(trade(60_010), now)
    m = a.tick((now += TICK))
    expect(m.stale).toBe(false)
    expect(m.price).toBe(60_010)
  })

  it('excludes stale assets from market-wide metrics and reports a fully stale market', () => {
    const market = new MarketAggregator()
    let now = 0
    // Only BTC (all buys) and ETH (all sells) trade; BTC notional is three times ETH's.
    for (let i = 0; i < 20; i++) {
      market.addTrade(trade(300, 1, 'buy', 'BTC'), now)
      market.addTrade(trade(100, 1, 'sell', 'ETH'), now)
      now += TICK
      market.tick(now, 'live')
    }
    let snapshot = market.tick((now += TICK), 'live')
    expect(snapshot.mode).toBe('live')
    expect(snapshot.assets.SOL.stale).toBe(true)
    expect(snapshot.global.stale).toBe(false)
    // Imbalance is weighted by notional: (300 - 100) / 400.
    expect(snapshot.global.raw.imbalance).toBeCloseTo(0.5, 6)
    expect(snapshot.global.raw.volumePerSec).toBeCloseTo(
      snapshot.assets.BTC.raw.volumePerSec + snapshot.assets.ETH.raw.volumePerSec,
      6,
    )

    for (let i = 0; i < 80; i++) snapshot = market.tick((now += TICK), 'live')
    expect(snapshot.global.stale).toBe(true)
    expect(snapshot.global.raw.volumePerSec).toBe(0)
  })

  it('forgets everything on reset', () => {
    const market = new MarketAggregator()
    market.addTrade(trade(100), 0)
    market.tick(TICK, 'live')
    market.reset()
    const snapshot = market.tick(TICK * 2, 'simulation')
    expect(snapshot.assets.BTC.price).toBeNull()
    expect(snapshot.global.stale).toBe(true)
  })
})
