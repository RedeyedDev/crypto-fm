import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeSocket } from '../../test/fakeSocket'
import { bookImbalance, midPrice } from '../normalize/bookImbalance'
import type { BookLevel } from '../normalize/bookImbalance'
import type { BookReading } from '../sentiment/types'
import { createBinanceBookProvider, parseBinanceDepth } from './binanceBook'
import type { SnapshotLoader } from './binanceBook'
import { createHyperliquidBookProvider, parseHyperliquidBook } from './hyperliquidBook'
import { LocalOrderBook } from './localOrderBook'
import type { DepthUpdate } from './localOrderBook'

/** Levels one basis point apart around 100, starting 0.3 bps from the mid price and never on the edge of a bin. */
const side = (direction: 1 | -1, size: number | ((bps: number) => number), count = 60): BookLevel[] =>
  Array.from({ length: count }, (_, i) => {
    const bps = i + 0.3
    return [100 * (1 + (direction * bps) / 1e4), typeof size === 'number' ? size : size(bps)]
  })

describe('order book imbalance', () => {
  it('is zero for a balanced book and signed towards the heavier side', () => {
    expect(bookImbalance(side(-1, 10), side(1, 10))).toBeCloseTo(0, 2)
    expect(bookImbalance(side(-1, 30), side(1, 10))).toBeGreaterThan(0.3)
    expect(bookImbalance(side(-1, 10), side(1, 30))).toBeLessThan(-0.3)
  })

  it('does not depend on price or tick size, so assets are comparable', () => {
    const scaled = (levels: BookLevel[], factor: number) => levels.map(([p, s]): BookLevel => [p * factor, s / factor])
    const coarse = (levels: BookLevel[]) => levels.filter((_, i) => i % 2 === 0).map(([p, s]): BookLevel => [p, s * 2])
    const plain = bookImbalance(side(-1, 20), side(1, 10))!
    expect(bookImbalance(scaled(side(-1, 20), 0.001), scaled(side(1, 10), 0.001))).toBeCloseTo(plain, 6)
    expect(bookImbalance(coarse(side(-1, 20)), coarse(side(1, 10)))).toBeCloseTo(plain, 1)
  })

  it('prefers liquidity near the price and ignores what is out of reach', () => {
    const near = bookImbalance(side(-1, (bps) => (bps < 5 ? 20 : 10)), side(1, 10))!
    const far = bookImbalance(side(-1, (bps) => (bps > 20 && bps < 25 ? 20 : 10)), side(1, 10))!
    const beyond = bookImbalance(side(-1, (bps) => (bps > 26 ? 1e6 : 10)), side(1, 10))!
    expect(near).toBeGreaterThan(far * 3)
    expect(far).toBeGreaterThan(0)
    expect(beyond).toBeCloseTo(0, 2)
  })

  it('limits the influence of a single wall', () => {
    const wall = (size: number) => bookImbalance(side(-1, (bps) => (Math.floor(bps) === 6 ? size : 10)), side(1, 10))!
    expect(wall(1e9)).toBeCloseTo(wall(1e4), 6)
    expect(wall(1e9)).toBeLessThan(0.25)
  })

  it('rejects empty, one-sided and crossed books', () => {
    expect(bookImbalance([], [])).toBeNull()
    expect(bookImbalance(side(-1, 10), [])).toBeNull()
    expect(bookImbalance([[101, 1]], [[100, 1]])).toBeNull()
    expect(midPrice([[99, 0], [98, 1]], [[102, 1]])).toBe(100)
  })
})

const update = (first: number, last: number, bids: BookLevel[] = [], asks: BookLevel[] = []): DepthUpdate => ({ first, last, bids, asks })
const snapshot = (lastUpdateId: number) => ({ lastUpdateId, bids: side(-1, 10), asks: side(1, 10) })

describe('LocalOrderBook', () => {
  it('buffers, drops what the snapshot contains and applies the rest in sequence', () => {
    const book = new LocalOrderBook()
    const price = side(-1, 10)[0][0]
    expect(book.apply(update(1, 5, [[price, 1]]))).toBe('buffered')
    expect(book.apply(update(6, 10, [[price, 2]]))).toBe('buffered')
    expect(book.synced).toBe(false)
    expect(book.load(snapshot(7))).toBe(true)
    expect(book.synced).toBe(true)
    expect(book.bids.get(price)).toBe(2)
    expect(book.apply(update(8, 10, [[price, 9]]))).toBe('ignored')
    expect(book.apply(update(11, 12, [[price, 3]]))).toBe('applied')
    expect(book.bids.get(price)).toBe(3)
    book.apply(update(13, 13, [[price, 0]]))
    expect(book.bids.has(price)).toBe(false)
  })

  it('asks for a newer snapshot when the first one is too old', () => {
    const book = new LocalOrderBook()
    book.apply(update(20, 25))
    expect(book.load(snapshot(18))).toBe(false)
    expect(book.synced).toBe(false)
    expect(book.load(snapshot(19))).toBe(true)
  })

  it('detects lost updates before and after the snapshot', () => {
    const early = new LocalOrderBook()
    early.apply(update(1, 2))
    expect(early.apply(update(4, 5))).toBe('gap')
    const late = new LocalOrderBook()
    late.load(snapshot(10))
    expect(late.apply(update(12, 13))).toBe('gap')
  })

  it('knows how far its snapshot reaches and ignores updates beyond it', () => {
    const book = new LocalOrderBook()
    book.load(snapshot(1))
    expect(book.covers(100, 25)).toBe(true)
    expect(book.covers(100.5, 25)).toBe(false)
    book.apply(update(2, 2, [[50, 1e6]]))
    expect(book.bids.has(50)).toBe(false)
  })
})

const depthMessage = (s: string, U: number, u: number) =>
  JSON.stringify({ stream: `${s.toLowerCase()}@depth@1000ms`, data: { e: 'depthUpdate', E: 1, s, U, u, b: [['99.9', '1']], a: [['100.1', '2']] } })

const bookMessage = (coin: string, time: number, bid = '10', ask = '10') =>
  JSON.stringify({ channel: 'l2Book', data: { coin, time, levels: [[{ px: '99.99', sz: bid, n: 1 }], [{ px: '100.01', sz: ask, n: 1 }]] } })

describe('order book messages', () => {
  it('parses Binance depth updates', () => {
    expect(parseBinanceDepth(depthMessage('BTCUSDT', 157, 160))).toEqual({
      symbol: 'BTCUSDT',
      update: { first: 157, last: 160, bids: [[99.9, 1]], asks: [[100.1, 2]] },
    })
  })

  it('parses Hyperliquid books', () => {
    expect(parseHyperliquidBook(bookMessage('HYPE', 7))).toEqual({ asset: 'HYPE', time: 7, bids: [[99.99, 10]], asks: [[100.01, 10]] })
  })

  it('ignores everything else', () => {
    for (const parse of [parseBinanceDepth, parseHyperliquidBook]) {
      for (const text of ['', 'null', '[]', '{}', '{"data":{}}', '{"channel":"l2Book","data":{"coin":"HYPE","time":1,"levels":[]}}']) {
        expect(parse(text)).toBeNull()
      }
    }
    expect(parseBinanceDepth(depthMessage('XRPUSDT', 1, 2))).toBeNull()
    expect(parseHyperliquidBook(bookMessage('BTC', 1))).toBeNull()
  })
})

describe('order book providers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function binance(load: SnapshotLoader) {
    const sockets: FakeSocket[] = []
    const readings: BookReading[] = []
    const provider = createBinanceBookProvider({
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
      loadSnapshot: load,
    })
    provider.start((reading) => readings.push(reading))
    const btc = () => readings.filter((r) => r.asset === 'BTC').at(-1)
    return { provider, sockets, readings, btc }
  }

  it('synchronizes a Binance book from a snapshot and the updates after it', async () => {
    const load = vi.fn<SnapshotLoader>(async () => snapshot(100))
    const { sockets, btc } = binance(load)
    sockets[0].open()
    expect(btc()?.state).toBe('syncing')
    sockets[0].message(depthMessage('BTCUSDT', 99, 101))
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledTimes(1)
    expect(btc()).toMatchObject({ state: 'live' })
    sockets[0].message(depthMessage('BTCUSDT', 102, 103))
    expect(btc()?.imbalance).not.toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('starts over after a gap instead of using a broken book', async () => {
    let id = 100
    const load = vi.fn<SnapshotLoader>(async () => snapshot(id))
    const { sockets, btc } = binance(load)
    sockets[0].open()
    sockets[0].message(depthMessage('BTCUSDT', 99, 101))
    await vi.advanceTimersByTimeAsync(0)
    sockets[0].message(depthMessage('BTCUSDT', 110, 111))
    expect(btc()).toMatchObject({ state: 'syncing', imbalance: null })
    id = 112
    sockets[0].message(depthMessage('BTCUSDT', 112, 113))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(load).toHaveBeenCalledTimes(2)
    expect(btc()?.state).toBe('live')
  })

  it('reports an unavailable book, retries ever more slowly and recovers', async () => {
    let broken = true
    const load = vi.fn<SnapshotLoader>(async () => {
      if (broken) throw new Error('429')
      return snapshot(1_000)
    })
    const { sockets, btc } = binance(load)
    sockets[0].open()
    let id = 100
    // Updates keep arriving, so the connection itself is healthy.
    const pass = async (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        sockets[0].message(depthMessage('BTCUSDT', id, id))
        id++
        await vi.advanceTimersByTimeAsync(1_000)
      }
    }
    await pass(20)
    expect(btc()).toEqual({ asset: 'BTC', state: 'unavailable', imbalance: null })
    const calls = load.mock.calls.length
    expect(calls).toBeLessThan(6)
    broken = false
    await pass(40)
    expect(btc()?.state).toBe('live')
    expect(sockets).toHaveLength(1)
  })

  it('rebuilds every book after a reconnect and stays silent once stopped', async () => {
    const { provider, sockets, readings, btc } = binance(async () => snapshot(100))
    sockets[0].open()
    sockets[0].message(depthMessage('BTCUSDT', 99, 101))
    await vi.advanceTimersByTimeAsync(0)
    expect(btc()?.state).toBe('live')
    sockets[0].drop()
    expect(btc()).toMatchObject({ state: 'syncing', imbalance: null })
    provider.stop()
    const count = readings.length
    await vi.advanceTimersByTimeAsync(300_000)
    expect(readings).toHaveLength(count)
  })

  it('subscribes to the Hyperliquid book, drops late messages and reports a lost connection', () => {
    const sockets: FakeSocket[] = []
    const readings: BookReading[] = []
    const provider = createHyperliquidBookProvider({
      createSocket: (url) => {
        const socket = new FakeSocket(url)
        sockets.push(socket)
        return socket
      },
    })
    provider.start((reading) => readings.push(reading))
    sockets[0].open()
    expect(JSON.parse(sockets[0].sent[0])).toMatchObject({ method: 'subscribe', subscription: { type: 'l2Book', coin: 'HYPE' } })
    sockets[0].message(bookMessage('HYPE', 10, '30', '10'))
    const live = readings.at(-1)!
    expect(live).toMatchObject({ asset: 'HYPE', state: 'live' })
    expect(live.imbalance).toBeGreaterThan(0)
    const count = readings.length
    sockets[0].message(bookMessage('HYPE', 9, '10', '30'))
    expect(readings).toHaveLength(count)
    sockets[0].drop()
    expect(readings.at(-1)).toEqual({ asset: 'HYPE', state: 'syncing', imbalance: null })
    provider.stop()
  })
})
