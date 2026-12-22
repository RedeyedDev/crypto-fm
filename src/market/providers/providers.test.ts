import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderStatus, Trade } from '../types'
import { createBinanceProvider, parseBinanceMessage } from './binance'
import { createHyperliquidProvider, parseHyperliquidMessage } from './hyperliquid'
import { ReconnectingSocket, backoffDelay } from './reconnectingSocket'
import type { SocketStatus, WebSocketLike } from './reconnectingSocket'
import { MarketSimulation } from './simulation'

/** A WebSocket the test drives by hand. */
class FakeSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly sent: string[] = []
  closed = false
  readonly url: string

  constructor(url: string) {
    this.url = url
  }
  send(data: string): void {
    this.sent.push(data)
  }
  close(): void {
    this.closed = true
  }
  open(): void {
    this.onopen?.({})
  }
  message(data: string): void {
    this.onmessage?.({ data })
  }
  drop(): void {
    this.onclose?.({})
  }
}

function harness(options: Partial<ConstructorParameters<typeof ReconnectingSocket>[0]> = {}) {
  const sockets: FakeSocket[] = []
  const statuses: SocketStatus[] = []
  const messages: string[] = []
  const socket = new ReconnectingSocket({
    urls: ['wss://one.test', 'wss://two.test'],
    createSocket: (url) => {
      const s = new FakeSocket(url)
      sockets.push(s)
      return s
    },
    onMessage: (data) => messages.push(data),
    onStatus: (status) => statuses.push(status),
    random: () => 0.5, // no jitter
    ...options,
  })
  return { socket, sockets, statuses, messages, last: () => statuses[statuses.length - 1] }
}

describe('ReconnectingSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('reports connecting, then open, and forwards messages', () => {
    const h = harness()
    h.socket.start()
    expect(h.last().state).toBe('connecting')
    h.sockets[0].open()
    expect(h.last().state).toBe('open')
    h.sockets[0].message('hello')
    expect(h.messages).toEqual(['hello'])
    expect(h.last().lastMessageAt).not.toBeNull()
  })

  it('reconnects with exponential backoff and rotates endpoints', () => {
    const h = harness()
    h.socket.start()
    h.sockets[0].open()
    h.sockets[0].drop()
    expect(h.last()).toMatchObject({ state: 'reconnecting', attempt: 1 })
    expect(h.last().retryAt).toBe(Date.now() + 1_000)

    vi.advanceTimersByTime(999)
    expect(h.sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(h.sockets).toHaveLength(2)
    expect(h.sockets[1].url).toBe('wss://two.test')

    // The next endpoint fails too: the delay doubles each time.
    for (const [attempt, delay] of [
      [2, 2_000],
      [3, 4_000],
      [4, 8_000],
    ]) {
      h.sockets[h.sockets.length - 1].drop()
      expect(h.last().attempt).toBe(attempt)
      const before = h.sockets.length
      vi.advanceTimersByTime(delay - 1)
      expect(h.sockets).toHaveLength(before)
      vi.advanceTimersByTime(1)
      expect(h.sockets).toHaveLength(before + 1)
    }
    expect(h.sockets[4].url).toBe('wss://one.test')
  })

  it('caps the backoff delay', () => {
    expect(backoffDelay(1)).toBe(1_000)
    expect(backoffDelay(5)).toBe(16_000)
    expect(backoffDelay(6)).toBe(30_000)
    expect(backoffDelay(50)).toBe(30_000)
  })

  it('applies jitter within the configured fraction', () => {
    const low = harness({ random: () => 0 })
    low.socket.start()
    low.sockets[0].drop()
    expect(low.last().retryAt).toBe(Date.now() + 800)

    const high = harness({ random: () => 1 })
    high.socket.start()
    high.sockets[0].drop()
    expect(high.last().retryAt).toBe(Date.now() + 1_200)
  })

  it('resets the attempt counter only after data flows again', () => {
    const h = harness()
    h.socket.start()
    h.sockets[0].drop()
    vi.advanceTimersByTime(1_000)
    h.sockets[1].open()
    // Open but silent: still counted as unproven.
    expect(h.last()).toMatchObject({ state: 'open', attempt: 1 })
    h.sockets[1].message('data')
    expect(h.last()).toMatchObject({ state: 'open', attempt: 0 })
    h.sockets[1].drop()
    expect(h.last()).toMatchObject({ state: 'reconnecting', attempt: 1 })
  })

  it('treats an error like a disconnect and ignores late events from the old socket', () => {
    const h = harness()
    h.socket.start()
    h.sockets[0].open()
    const handlers = { onerror: h.sockets[0].onerror, onclose: h.sockets[0].onclose }
    handlers.onerror?.({})
    expect(h.last().state).toBe('reconnecting')
    expect(h.sockets[0].closed).toBe(true)
    // The browser fires close after error; that must not schedule a second retry.
    handlers.onclose?.({})
    expect(h.last().attempt).toBe(1)
    vi.advanceTimersByTime(1_000)
    expect(h.sockets).toHaveLength(2)
  })

  it('forces a reconnect when an open connection goes silent', () => {
    const h = harness({ idleTimeoutMs: 5_000 })
    h.socket.start()
    h.sockets[0].open()
    vi.advanceTimersByTime(4_000)
    h.sockets[0].message('tick')
    vi.advanceTimersByTime(4_999)
    expect(h.last().state).toBe('open')
    vi.advanceTimersByTime(1)
    expect(h.last().state).toBe('reconnecting')
    expect(h.sockets[0].closed).toBe(true)
  })

  it('sends subscriptions on every connection and heartbeats while open', () => {
    const h = harness({
      onOpen: (send) => send('subscribe'),
      heartbeat: { intervalMs: 1_000, message: 'ping' },
    })
    h.socket.start()
    h.sockets[0].open()
    vi.advanceTimersByTime(2_500)
    expect(h.sockets[0].sent).toEqual(['subscribe', 'ping', 'ping'])

    h.sockets[0].drop()
    vi.advanceTimersByTime(1_000)
    h.sockets[1].open()
    expect(h.sockets[1].sent).toEqual(['subscribe'])
    // The old socket's heartbeat is gone.
    vi.advanceTimersByTime(5_000)
    expect(h.sockets[0].sent).toHaveLength(3)
  })

  it('stops for good when asked', () => {
    const h = harness()
    h.socket.start()
    h.sockets[0].open()
    h.sockets[0].drop()
    h.socket.stop()
    expect(h.last().state).toBe('idle')
    vi.advanceTimersByTime(60_000)
    expect(h.sockets).toHaveLength(1)
  })

  it('retries immediately on request while waiting', () => {
    const h = harness()
    h.socket.start()
    h.sockets[0].drop()
    h.socket.retryNow()
    expect(h.sockets).toHaveLength(2)
    vi.advanceTimersByTime(60_000)
    expect(h.sockets).toHaveLength(2)
  })

  it('survives a socket constructor that throws', () => {
    let calls = 0
    const h = harness({
      createSocket: () => {
        calls++
        throw new Error('blocked')
      },
    })
    h.socket.start()
    expect(h.last()).toMatchObject({ state: 'reconnecting', attempt: 1 })
    vi.advanceTimersByTime(1_000)
    expect(calls).toBe(2)
  })
})

describe('exchange message parsing', () => {
  it('parses a Binance aggregate trade', () => {
    const frame =
      '{"stream":"solusdt@aggTrade","data":{"e":"aggTrade","E":1797964331647,"s":"SOLUSDT","a":691429949,"p":"57.26000000","q":"3.84300000","f":2123573151,"l":2123573151,"T":1797964331646,"m":false,"M":true}}'
    expect(parseBinanceMessage(frame)).toEqual<Trade>({
      asset: 'SOL',
      price: 57.26,
      size: 3.843,
      side: 'buy',
      time: 1797964331646,
    })
  })

  it('reads the Binance maker flag as the aggressor side', () => {
    const frame = (m: boolean) =>
      JSON.stringify({ stream: 'btcusdt@aggTrade', data: { e: 'aggTrade', s: 'BTCUSDT', p: '1', q: '1', T: 1, m } })
    expect(parseBinanceMessage(frame(true))?.side).toBe('sell')
    expect(parseBinanceMessage(frame(false))?.side).toBe('buy')
  })

  it('ignores Binance frames it does not understand', () => {
    expect(parseBinanceMessage('not json')).toBeNull()
    expect(parseBinanceMessage('{"result":null,"id":1}')).toBeNull()
    expect(parseBinanceMessage('{"data":{"e":"aggTrade","s":"XRPUSDT","p":"1","q":"1","T":1,"m":false}}')).toBeNull()
    expect(parseBinanceMessage('{"data":{"e":"aggTrade","s":"BTCUSDT","p":"oops","q":"1","T":1,"m":false}}')).toBeNull()
  })

  it('parses Hyperliquid trades and maps B/A to buy/sell', () => {
    const frame = JSON.stringify({
      channel: 'trades',
      data: [
        { coin: 'HYPE', side: 'B', px: '64.636', sz: '1.7', time: 1797964323048, hash: '0x0', tid: 1 },
        { coin: 'HYPE', side: 'A', px: '64.657', sz: '1.23', time: 1797964344081, hash: '0x1', tid: 2 },
        { coin: 'BTC', side: 'A', px: '45216.0', sz: '0.1', time: 1, hash: '0x2', tid: 3 },
        { coin: 'HYPE', side: '?', px: '1', sz: '1', time: 1 },
      ],
    })
    expect(parseHyperliquidMessage(frame)).toEqual<Trade[]>([
      { asset: 'HYPE', price: 64.636, size: 1.7, side: 'buy', time: 1797964323048 },
      { asset: 'HYPE', price: 64.657, size: 1.23, side: 'sell', time: 1797964344081 },
    ])
  })

  it('ignores Hyperliquid control frames', () => {
    expect(parseHyperliquidMessage('{"channel":"pong"}')).toEqual([])
    expect(parseHyperliquidMessage('{"channel":"subscriptionResponse","data":{"method":"subscribe"}}')).toEqual([])
    expect(parseHyperliquidMessage('garbage')).toEqual([])
  })
})

describe('live providers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('Binance provider emits trades and status for its assets', () => {
    const sockets: FakeSocket[] = []
    const trades: Trade[] = []
    const statuses: ProviderStatus[] = []
    const provider = createBinanceProvider({
      createSocket: (url) => {
        const s = new FakeSocket(url)
        sockets.push(s)
        return s
      },
    })
    provider.start({ onTrade: (t) => trades.push(t), onStatus: (s) => statuses.push(s) })
    expect(sockets[0].url).toContain('btcusdt@aggTrade/ethusdt@aggTrade/solusdt@aggTrade/dogeusdt@aggTrade')
    sockets[0].open()
    sockets[0].message(
      '{"stream":"dogeusdt@aggTrade","data":{"e":"aggTrade","s":"DOGEUSDT","p":"0.04789","q":"102","T":5,"m":true}}',
    )
    expect(trades).toEqual([{ asset: 'DOGE', price: 0.04789, size: 102, side: 'sell', time: 5 }])
    expect(statuses[statuses.length - 1]).toMatchObject({ id: 'binance', state: 'open' })
    expect(provider.assets).toEqual(['BTC', 'ETH', 'SOL', 'DOGE'])
    provider.stop()
    expect(sockets[0].closed).toBe(true)
  })

  it('Hyperliquid provider subscribes, keeps the link alive and skips the replayed backlog', () => {
    const sockets: FakeSocket[] = []
    const trades: Trade[] = []
    const provider = createHyperliquidProvider({
      createSocket: (url) => {
        const s = new FakeSocket(url)
        sockets.push(s)
        return s
      },
    })
    provider.start({ onTrade: (t) => trades.push(t), onStatus: () => {} })
    sockets[0].open()
    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      method: 'subscribe',
      subscription: { type: 'trades', coin: 'HYPE' },
    })

    const row = (px: string) => ({ coin: 'HYPE', side: 'B', px, sz: '1', time: 1 })
    // First frame after subscribing is a replay of recent trades: only its latest price is used.
    sockets[0].message(JSON.stringify({ channel: 'trades', data: [row('60'), row('61'), row('62')] }))
    expect(trades.map((t) => t.price)).toEqual([62])
    sockets[0].message(JSON.stringify({ channel: 'trades', data: [row('63'), row('64')] }))
    expect(trades.map((t) => t.price)).toEqual([62, 63, 64])

    vi.advanceTimersByTime(25_000)
    expect(sockets[0].sent[1]).toBe('{"method":"ping"}')
    provider.stop()
  })
})

describe('MarketSimulation', () => {
  it('is reproducible for a given seed and differs between seeds', () => {
    const run = (seed: number) => {
      const sim = new MarketSimulation(seed)
      const out: Trade[] = []
      for (let i = 0; i < 50; i++) out.push(...sim.step(100, i * 100))
      return out
    }
    expect(run(7)).toEqual(run(7))
    expect(run(7)).not.toEqual(run(8))
  })

  it('prints plausible trades for every asset', () => {
    const sim = new MarketSimulation(3)
    const trades: Trade[] = []
    for (let i = 0; i < 300; i++) trades.push(...sim.step(100, i * 100))
    for (const asset of ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE'] as const) {
      const own = trades.filter((t) => t.asset === asset)
      expect(own.length).toBeGreaterThan(20)
      expect(own.every((t) => t.price > 0 && t.size > 0 && Number.isFinite(t.price))).toBe(true)
      expect(own.some((t) => t.side === 'buy') && own.some((t) => t.side === 'sell')).toBe(true)
    }
  })
})
