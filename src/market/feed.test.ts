import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MarketFeed } from './feed'
import type { BookReading } from './sentiment/types'
import type { MarketDataProvider, MarketSnapshot, OrderBookProvider, ProviderHandlers, ProviderId, ProviderStatus } from './types'

/** A provider the test controls: it records start/stop and lets the test push trades and statuses. */
function fakeProvider(id: ProviderId) {
  const state = { started: 0, stopped: 0, handlers: null as ProviderHandlers | null }
  const provider: MarketDataProvider = {
    id,
    label: id,
    assets: ['BTC'],
    start(handlers) {
      state.started++
      state.handlers = handlers
    },
    stop() {
      state.stopped++
    },
  }
  const status = (s: ProviderStatus['state'], attempt = 0): ProviderStatus => ({
    id,
    label: id,
    assets: ['BTC'],
    state: s,
    attempt,
    lastMessageAt: null,
    retryAt: null,
  })
  return { provider, state, status }
}

function setup() {
  const live = fakeProvider('binance')
  const sim = fakeProvider('simulation')
  const feed = new MarketFeed({
    createLiveProviders: () => [live.provider],
    createSimulationProvider: () => sim.provider,
  })
  const snapshots: MarketSnapshot[] = []
  const statuses: ProviderStatus[][] = []
  feed.onSnapshot((s) => snapshots.push(s))
  feed.onStatus((s) => statuses.push(s))
  const lastSnapshot = () => snapshots[snapshots.length - 1]
  return { feed, live, sim, snapshots, statuses, lastSnapshot }
}

describe('MarketFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts only the providers of the selected mode', () => {
    const { feed, live, sim } = setup()
    feed.start('live')
    expect(live.state.started).toBe(1)
    expect(sim.state.started).toBe(0)
    expect(feed.mode).toBe('live')
    feed.stop()
    expect(live.state.stopped).toBe(1)
  })

  it('publishes snapshots on its own timer, labeled with the mode', () => {
    const { feed, live, snapshots, lastSnapshot } = setup()
    feed.start('live')
    live.state.handlers?.onTrade({ asset: 'BTC', price: 60_000, size: 0.5, side: 'buy', time: 1 })
    vi.advanceTimersByTime(500)
    expect(snapshots).toHaveLength(1)
    expect(lastSnapshot().mode).toBe('live')
    expect(lastSnapshot().assets.BTC.price).toBe(60_000)
    vi.advanceTimersByTime(1_500)
    expect(snapshots).toHaveLength(4)
    feed.stop()
    vi.advanceTimersByTime(5_000)
    expect(snapshots).toHaveLength(4)
  })

  it('switches from live to simulation only when asked, replacing providers and history', () => {
    const { feed, live, sim, lastSnapshot } = setup()
    feed.start('live')
    live.state.handlers?.onTrade({ asset: 'BTC', price: 60_000, size: 1, side: 'buy', time: 1 })
    vi.advanceTimersByTime(500)
    expect(lastSnapshot().assets.BTC.price).toBe(60_000)

    feed.setMode('simulation')
    expect(feed.mode).toBe('simulation')
    expect(live.state.stopped).toBe(1)
    expect(sim.state.started).toBe(1)
    vi.advanceTimersByTime(500)
    // Live prices never leak into the simulated market.
    expect(lastSnapshot().mode).toBe('simulation')
    expect(lastSnapshot().assets.BTC.price).toBeNull()

    sim.state.handlers?.onTrade({ asset: 'BTC', price: 123, size: 1, side: 'sell', time: 2 })
    vi.advanceTimersByTime(500)
    expect(lastSnapshot().assets.BTC.price).toBe(123)

    feed.setMode('live')
    expect(sim.state.stopped).toBe(1)
    expect(live.state.started).toBe(2)
    vi.advanceTimersByTime(500)
    expect(lastSnapshot().mode).toBe('live')
    expect(lastSnapshot().assets.BTC.price).toBeNull()
  })

  it('never falls back to simulation when the live connection fails', () => {
    const { feed, live, sim, statuses, lastSnapshot } = setup()
    feed.start('live')
    live.state.handlers?.onStatus(live.status('reconnecting', 5))
    vi.advanceTimersByTime(60_000)
    expect(sim.state.started).toBe(0)
    expect(feed.mode).toBe('live')
    expect(lastSnapshot().mode).toBe('live')
    // The outage is reported as an outage: no data, everything stale.
    expect(lastSnapshot().global.stale).toBe(true)
    expect(lastSnapshot().assets.BTC.stale).toBe(true)
    expect(statuses[statuses.length - 1][0]).toMatchObject({ id: 'binance', state: 'reconnecting', attempt: 5 })
  })

  it('drops late callbacks from providers of the previous mode', () => {
    const { feed, live, statuses, lastSnapshot } = setup()
    feed.start('live')
    const stale = live.state.handlers
    feed.setMode('simulation')
    stale?.onTrade({ asset: 'BTC', price: 60_000, size: 1, side: 'buy', time: 1 })
    stale?.onStatus(live.status('open'))
    vi.advanceTimersByTime(500)
    expect(lastSnapshot().assets.BTC.price).toBeNull()
    expect(statuses[statuses.length - 1].map((s) => s.id)).toEqual(['simulation'])
  })

  it('ignores a request for the mode that is already running', () => {
    const { feed, live } = setup()
    feed.start('live')
    feed.setMode('live')
    expect(live.state.started).toBe(1)
    expect(live.state.stopped).toBe(0)
  })

  it('keeps its windows in real time when a background tab slows the timer down', () => {
    let now = 0
    const live = fakeProvider('binance')
    const feed = new MarketFeed({ createLiveProviders: () => [live.provider], now: () => now })
    const snapshots: MarketSnapshot[] = []
    feed.onSnapshot((s) => snapshots.push(s))
    feed.start('live')
    // The timer fires every 500 ms of fake time, but the wall clock moves 2 s each time.
    for (let i = 0; i < 10; i++) {
      for (let k = 0; k < 8; k++) live.state.handlers?.onTrade({ asset: 'BTC', price: 100, size: 1, side: 'buy', time: 0 })
      now += 2_000
      vi.advanceTimersByTime(500)
    }
    feed.stop()
    expect(snapshots).toHaveLength(10)
    // 8 trades per 2 s are 4 per second, not 16.
    expect(snapshots[9].assets.BTC.raw.tradesPerSec).toBeCloseTo(4, 6)
  })

  it('runs the built-in simulation end to end', () => {
    const feed = new MarketFeed({ createLiveProviders: () => [] })
    const snapshots: MarketSnapshot[] = []
    feed.onSnapshot((s) => snapshots.push(s))
    feed.start('simulation')
    vi.advanceTimersByTime(30_000)
    feed.stop()
    const last = snapshots[snapshots.length - 1]
    expect(last.mode).toBe('simulation')
    expect(last.global.stale).toBe(false)
    for (const asset of ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE'] as const) {
      expect(last.assets[asset].stale).toBe(false)
      expect(last.assets[asset].price).toBeGreaterThan(0)
    }
  })

  it('runs the order books beside the live trades only, and survives without them', () => {
    const live = fakeProvider('binance')
    const sim = fakeProvider('simulation')
    const book = { started: 0, stopped: 0, push: null as unknown as (reading: BookReading) => void }
    const books: OrderBookProvider = {
      label: 'Binance',
      assets: ['BTC'],
      start: (onReading) => {
        book.started++
        book.push = onReading
      },
      stop: () => {
        book.stopped++
      },
    }
    const feed = new MarketFeed({
      createLiveProviders: () => [live.provider],
      createLiveBooks: () => [books],
      createSimulationProvider: () => sim.provider,
    })
    const snapshots: MarketSnapshot[] = []
    feed.onSnapshot((snapshot) => snapshots.push(snapshot))
    const btc = () => {
      live.state.handlers?.onTrade({ asset: 'BTC', price: 100, size: 1, side: 'buy', time: 0 })
      vi.advanceTimersByTime(500)
      return snapshots[snapshots.length - 1].sentiment.assets.BTC
    }
    feed.start('live')
    expect(btc()).toMatchObject({ available: true, book: 'none', signals: { book: null } })
    book.push({ asset: 'BTC', state: 'live', imbalance: 0.4 })
    expect(btc().book).toBe('live')
    expect(btc().signals.book).toBeGreaterThan(0)
    book.push({ asset: 'BTC', state: 'unavailable', imbalance: null })
    expect(btc()).toMatchObject({ available: true, book: 'unavailable', signals: { book: null } })

    const late = book.push
    feed.setMode('simulation')
    expect(book).toMatchObject({ started: 1, stopped: 1 })
    late({ asset: 'BTC', state: 'live', imbalance: 1 })
    expect(btc().book).toBe('none')
    feed.stop()
  })

  it('starts a scenario from its beginning, and only while simulating', () => {
    const live = fakeProvider('binance')
    const sim = fakeProvider('simulation')
    const chosen: string[] = []
    const feed = new MarketFeed({
      createLiveProviders: () => [live.provider],
      createSimulationProvider: (scenario) => {
        chosen.push(scenario)
        return sim.provider
      },
    })
    feed.start('live')
    feed.setScenario('sellOff')
    expect(chosen).toEqual([])
    expect(live.state.started).toBe(1)
    feed.setMode('simulation')
    feed.setScenario('rally')
    feed.setScenario('rally')
    expect(chosen).toEqual(['sellOff', 'rally'])
    feed.stop()
  })
})
