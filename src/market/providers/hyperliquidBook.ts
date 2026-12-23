import { bookImbalance } from '../normalize/bookImbalance'
import type { BookLevel } from '../normalize/bookImbalance'
import type { AssetId, OrderBookProvider } from '../types'
import { HYPERLIQUID_COINS, HYPERLIQUID_URL } from './hyperliquid'
import { ReconnectingSocket } from './reconnectingSocket'
import type { SocketFactory } from './reconnectingSocket'

/**
 * Only 20 levels per side are published. At full precision they end about 4 bps from
 * the mid price; grouped to four significant figures they reach about 28 bps.
 */
const SIGNIFICANT_FIGURES = 4

export interface HyperliquidBook {
  asset: AssetId
  time: number
  bids: BookLevel[]
  asks: BookLevel[]
}

/** Parses `{"channel":"l2Book","data":{"coin":"HYPE","time":…,"levels":[[{"px":"68.78","sz":"4","n":8}],[…]]}}`. */
export function parseHyperliquidBook(data: string): HyperliquidBook | null {
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  const { channel, data: body } = (message ?? {}) as { channel?: unknown; data?: Record<string, unknown> }
  if (channel !== 'l2Book' || !body || !Array.isArray(body.levels)) return null
  const asset = HYPERLIQUID_COINS[String(body.coin)]
  const time = Number(body.time)
  const side = (rows: unknown): BookLevel[] | null => {
    if (!Array.isArray(rows)) return null
    const levels = (rows as Record<string, unknown>[]).map((row): BookLevel => [Number(row?.px), Number(row?.sz)])
    return levels.every(([price, size]) => Number.isFinite(price) && Number.isFinite(size)) ? levels : null
  }
  const bids = side(body.levels[0])
  const asks = side(body.levels[1])
  return asset && Number.isFinite(time) && bids && asks ? { asset, time, bids, asks } : null
}

export interface HyperliquidBookOptions {
  url?: string
  createSocket?: SocketFactory
}

/** Every message is a complete book, so there is nothing to synchronize, only order and validity to check. */
export function createHyperliquidBookProvider(options: HyperliquidBookOptions = {}): OrderBookProvider {
  const assets = Object.values(HYPERLIQUID_COINS)
  let socket: ReconnectingSocket | null = null

  return {
    label: 'Hyperliquid',
    assets,
    start(onReading) {
      this.stop()
      const latest = new Map<AssetId, number>()
      socket = new ReconnectingSocket({
        urls: [options.url ?? HYPERLIQUID_URL],
        createSocket: options.createSocket,
        heartbeat: { intervalMs: 25_000, message: JSON.stringify({ method: 'ping' }) },
        idleTimeoutMs: 60_000,
        onOpen: (send) => {
          for (const coin of Object.keys(HYPERLIQUID_COINS)) {
            send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin, nSigFigs: SIGNIFICANT_FIGURES } }))
          }
        },
        onMessage: (data) => {
          const book = parseHyperliquidBook(data)
          if (!book || book.time < (latest.get(book.asset) ?? 0)) return
          latest.set(book.asset, book.time)
          const imbalance = bookImbalance(book.bids, book.asks)
          onReading({ asset: book.asset, state: imbalance === null ? 'syncing' : 'live', imbalance })
        },
        onStatus: ({ state, attempt }) => {
          if (state !== 'reconnecting' && state !== 'connecting') return
          latest.clear()
          for (const asset of assets) onReading({ asset, state: attempt >= 3 ? 'unavailable' : 'syncing', imbalance: null })
        },
      })
      socket.start()
    },
    stop() {
      socket?.stop()
      socket = null
    },
  }
}
