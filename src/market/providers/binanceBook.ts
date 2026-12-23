import { DEFAULT_BOOK_OPTIONS, bookImbalance, midPrice } from '../normalize/bookImbalance'
import type { BookLevel } from '../normalize/bookImbalance'
import type { BookReading } from '../sentiment/types'
import type { AssetId, OrderBookProvider } from '../types'
import { BINANCE_SYMBOLS } from './binance'
import { LocalOrderBook } from './localOrderBook'
import type { DepthSnapshot, DepthUpdate } from './localOrderBook'
import { ReconnectingSocket, backoffDelay } from './reconnectingSocket'
import type { SocketFactory } from './reconnectingSocket'

/** Once per second is plenty for a signal that is averaged over many seconds. */
const STREAMS = Object.keys(BINANCE_SYMBOLS)
  .map((symbol) => `${symbol.toLowerCase()}@depth@1000ms`)
  .join('/')

export const BINANCE_BOOK_URLS = [
  `wss://stream.binance.com:443/stream?streams=${STREAMS}`,
  `wss://data-stream.binance.vision/stream?streams=${STREAMS}`,
] as const

const SNAPSHOT_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'] as const
/** 1000 levels reach about 50 bps on BTC, the tightest book, and much further on the others. */
const SNAPSHOT_LEVELS = 1_000
const SNAPSHOT_TIMEOUT_MS = 10_000
/** Snapshots are rate limited, so repeated failures back off well beyond the socket's own pace. */
const RETRY = { baseMs: 2_000, maxMs: 120_000, factor: 2, jitter: 0 }
const FAILURES_BEFORE_UNAVAILABLE = 3

export type SnapshotLoader = (symbol: string, attempt: number, signal: AbortSignal) => Promise<DepthSnapshot>

function parseLevels(rows: unknown): BookLevel[] | null {
  if (!Array.isArray(rows)) return null
  const levels: BookLevel[] = []
  for (const row of rows as unknown[]) {
    const price = Number((row as unknown[])?.[0])
    const size = Number((row as unknown[])?.[1])
    if (!Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size < 0) return null
    levels.push([price, size])
  }
  return levels
}

/** Parses `{"stream":…,"data":{"e":"depthUpdate","s":"BTCUSDT","U":157,"u":160,"b":[["0.0024","10"]],"a":[…]}}`. */
export function parseBinanceDepth(data: string): { symbol: string; update: DepthUpdate } | null {
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  const payload = (message as { data?: Record<string, unknown> } | null)?.data
  if (!payload || payload.e !== 'depthUpdate') return null
  const symbol = String(payload.s)
  const first = Number(payload.U)
  const last = Number(payload.u)
  const bids = parseLevels(payload.b)
  const asks = parseLevels(payload.a)
  if (!BINANCE_SYMBOLS[symbol] || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) || !bids || !asks) return null
  return { symbol, update: { first, last, bids, asks } }
}

const loadSnapshot: SnapshotLoader = async (symbol, attempt, signal) => {
  const host = SNAPSHOT_HOSTS[attempt % SNAPSHOT_HOSTS.length]
  const response = await fetch(`${host}/api/v3/depth?symbol=${symbol}&limit=${SNAPSHOT_LEVELS}`, { signal })
  if (!response.ok) throw new Error(`Snapshot failed with status ${response.status}`)
  const body = (await response.json()) as { lastUpdateId?: unknown; bids?: unknown; asks?: unknown }
  const lastUpdateId = Number(body.lastUpdateId)
  const bids = parseLevels(body.bids)
  const asks = parseLevels(body.asks)
  if (!Number.isSafeInteger(lastUpdateId) || !bids?.length || !asks?.length) throw new Error('Snapshot is malformed')
  return { lastUpdateId, bids, asks }
}

export interface BinanceBookOptions {
  urls?: readonly string[]
  createSocket?: SocketFactory
  loadSnapshot?: SnapshotLoader
}

interface SymbolState {
  asset: AssetId
  book: LocalOrderBook
  failures: number
  request: AbortController | null
  retry: ReturnType<typeof setTimeout> | null
}

/** Order books of the Binance assets. Runs on its own socket: losing it never affects the trades. */
export function createBinanceBookProvider(options: BinanceBookOptions = {}): OrderBookProvider {
  const load = options.loadSnapshot ?? loadSnapshot
  const symbols = new Map<string, SymbolState>()
  let socket: ReconnectingSocket | null = null
  let connectionFailures = 0
  let publish: (reading: BookReading) => void = () => {}

  const pending = (state: SymbolState) =>
    publish({
      asset: state.asset,
      state: Math.max(state.failures, connectionFailures) >= FAILURES_BEFORE_UNAVAILABLE ? 'unavailable' : 'syncing',
      imbalance: null,
    })

  /** Forgets the book. The next update starts the synchronization from the beginning. */
  const restart = (state: SymbolState) => {
    state.request?.abort()
    state.request = null
    if (state.retry) clearTimeout(state.retry)
    state.retry = null
    state.book.reset()
    pending(state)
  }

  /** Starts over after a delay that grows with every failure in a row. */
  const fail = (symbol: string, state: SymbolState) => {
    state.failures++
    restart(state)
    state.retry = setTimeout(() => {
      state.retry = null
      void synchronize(symbol, state)
    }, backoffDelay(state.failures, RETRY))
  }

  const synchronize = async (symbol: string, state: SymbolState) => {
    const request = new AbortController()
    state.request = request
    const timeout = setTimeout(() => request.abort(), SNAPSHOT_TIMEOUT_MS)
    let loaded = false
    try {
      const snapshot = await load(symbol, state.failures, request.signal)
      if (state.request !== request) return
      loaded = state.book.load(snapshot)
    } catch {
      // Offline, blocked or rate limited: handled like a snapshot that does not fit.
    } finally {
      clearTimeout(timeout)
    }
    if (state.request !== request) return
    state.request = null
    if (loaded) measure(symbol, state)
    else fail(symbol, state)
  }

  const measure = (symbol: string, state: SymbolState) => {
    const { bids, asks } = state.book
    const mid = midPrice(bids, asks)
    if (mid === null || !state.book.covers(mid, DEFAULT_BOOK_OPTIONS.bandBps)) {
      // Broken, or the price has moved to the edge of the snapshot: a new one is needed.
      fail(symbol, state)
      return
    }
    state.failures = 0
    publish({ asset: state.asset, state: 'live', imbalance: bookImbalance(bids, asks) })
  }

  const handleUpdate = (symbol: string, update: DepthUpdate) => {
    const state = symbols.get(symbol)
    if (!state) return
    const result = state.book.apply(update)
    if (result === 'gap') fail(symbol, state)
    else if (result === 'applied') measure(symbol, state)
    else if (result === 'buffered' && !state.request && !state.retry) void synchronize(symbol, state)
  }

  return {
    label: 'Binance',
    assets: Object.values(BINANCE_SYMBOLS),
    start(onReading) {
      this.stop()
      publish = onReading
      for (const [symbol, asset] of Object.entries(BINANCE_SYMBOLS)) {
        symbols.set(symbol, { asset, book: new LocalOrderBook(), failures: 0, request: null, retry: null })
      }
      socket = new ReconnectingSocket({
        urls: options.urls ?? BINANCE_BOOK_URLS,
        createSocket: options.createSocket,
        idleTimeoutMs: 15_000,
        onMessage: (data) => {
          const message = parseBinanceDepth(data)
          if (message) handleUpdate(message.symbol, message.update)
        },
        // Updates were missed while the socket was away, so every book starts over.
        onStatus: ({ state, attempt }) => {
          connectionFailures = attempt
          if (state === 'reconnecting' || state === 'connecting') symbols.forEach(restart)
        },
      })
      socket.start()
    },
    stop() {
      publish = () => {}
      socket?.stop()
      socket = null
      symbols.forEach(restart)
      symbols.clear()
    },
  }
}
