import type { AssetId, MarketDataProvider, ProviderHandlers, Trade } from '../types'
import { ReconnectingSocket } from './reconnectingSocket'
import type { SocketFactory } from './reconnectingSocket'

/** Binance spot symbols → assets. HYPE is not served from here (see hyperliquid.ts). */
export const BINANCE_SYMBOLS: Record<string, AssetId> = {
  BTCUSDT: 'BTC',
  ETHUSDT: 'ETH',
  SOLUSDT: 'SOL',
  DOGEUSDT: 'DOGE',
}

const STREAMS = Object.keys(BINANCE_SYMBOLS)
  .map((symbol) => `${symbol.toLowerCase()}@aggTrade`)
  .join('/')

/**
 * Public combined-stream endpoints (no API key). Port 443 is tried first because
 * it passes most firewalls; the market-data-only host is the fallback.
 */
export const BINANCE_URLS = [
  `wss://stream.binance.com:443/stream?streams=${STREAMS}`,
  `wss://data-stream.binance.vision/stream?streams=${STREAMS}`,
] as const

/**
 * Parses one combined-stream frame:
 *   {"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","s":"BTCUSDT","p":"…","q":"…","T":…,"m":false}}
 * `m` is "buyer is the market maker", so the aggressor is the seller when it is true.
 */
export function parseBinanceMessage(data: string): Trade | null {
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  const payload = (message as { data?: Record<string, unknown> } | null)?.data
  if (!payload || payload.e !== 'aggTrade') return null
  const asset = BINANCE_SYMBOLS[String(payload.s)]
  if (!asset) return null
  const price = Number(payload.p)
  const size = Number(payload.q)
  const time = Number(payload.T)
  if (!Number.isFinite(price) || !Number.isFinite(size) || !Number.isFinite(time)) return null
  return { asset, price, size, side: payload.m === true ? 'sell' : 'buy', time }
}

export interface BinanceProviderOptions {
  urls?: readonly string[]
  createSocket?: SocketFactory
}

export function createBinanceProvider(options: BinanceProviderOptions = {}): MarketDataProvider {
  const assets = Object.values(BINANCE_SYMBOLS)
  let socket: ReconnectingSocket | null = null

  return {
    id: 'binance',
    label: 'Binance',
    assets,
    start(handlers: ProviderHandlers) {
      socket?.stop()
      socket = new ReconnectingSocket({
        urls: options.urls ?? BINANCE_URLS,
        createSocket: options.createSocket,
        // Four busy symbols share this socket, so a silent 15 s means a dead connection.
        // Protocol-level pings from Binance are answered by the browser itself.
        idleTimeoutMs: 15_000,
        onMessage: (data) => {
          const trade = parseBinanceMessage(data)
          if (trade) handlers.onTrade(trade)
        },
        onStatus: (status) => handlers.onStatus({ id: 'binance', label: 'Binance', assets, ...status }),
      })
      socket.start()
    },
    stop() {
      socket?.stop()
      socket = null
    },
  }
}
