import type { AssetId, MarketDataProvider, ProviderHandlers, Trade } from '../types'
import { ReconnectingSocket } from './reconnectingSocket'
import type { SocketFactory } from './reconnectingSocket'

export const HYPERLIQUID_URL = 'wss://api.hyperliquid.xyz/ws'

/** Hyperliquid perpetual tickers → assets. */
export const HYPERLIQUID_COINS: Record<string, AssetId> = { HYPE: 'HYPE' }

/**
 * Parses one frame of the public `trades` feed:
 *   {"channel":"trades","data":[{"coin":"HYPE","side":"B","px":"64.6","sz":"1.7","time":…}]}
 * `side` is the aggressor: "B" (bid) is a buy, "A" (ask) is a sell. The documentation does not
 * say so; checked against live quotes, "B" trades print at the ask and "A" trades at the bid.
 * Other channels (subscriptionResponse, pong) yield an empty list.
 */
export function parseHyperliquidMessage(data: string): Trade[] {
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return []
  }
  const { channel, data: rows } = (message ?? {}) as { channel?: unknown; data?: unknown }
  if (channel !== 'trades' || !Array.isArray(rows)) return []
  const trades: Trade[] = []
  for (const row of rows as Record<string, unknown>[]) {
    const asset = HYPERLIQUID_COINS[String(row?.coin)]
    const price = Number(row?.px)
    const size = Number(row?.sz)
    const time = Number(row?.time)
    if (!asset || !Number.isFinite(price) || !Number.isFinite(size) || !Number.isFinite(time)) continue
    if (row.side !== 'B' && row.side !== 'A') continue
    trades.push({ asset, price, size, side: row.side === 'B' ? 'buy' : 'sell', time })
  }
  return trades
}

export interface HyperliquidProviderOptions {
  url?: string
  createSocket?: SocketFactory
}

export function createHyperliquidProvider(options: HyperliquidProviderOptions = {}): MarketDataProvider {
  const assets = Object.values(HYPERLIQUID_COINS)
  let socket: ReconnectingSocket | null = null

  return {
    id: 'hyperliquid',
    label: 'Hyperliquid',
    assets,
    start(handlers: ProviderHandlers) {
      socket?.stop()
      let awaitingBacklog = true
      socket = new ReconnectingSocket({
        urls: [options.url ?? HYPERLIQUID_URL],
        createSocket: options.createSocket,
        // The server drops connections that send nothing for 60 s; ping well inside that.
        heartbeat: { intervalMs: 25_000, message: JSON.stringify({ method: 'ping' }) },
        // Pongs arrive every 25 s, so 60 s of total silence means the link is dead.
        idleTimeoutMs: 60_000,
        onOpen: (send) => {
          awaitingBacklog = true
          for (const coin of Object.keys(HYPERLIQUID_COINS)) {
            send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } }))
          }
        },
        onMessage: (data) => {
          let trades = parseHyperliquidMessage(data)
          if (trades.length === 0) return
          if (awaitingBacklog) {
            // The first frame after subscribing replays recent trades. Counting that
            // backlog as "now" would fake a burst of activity, so keep only the latest price.
            awaitingBacklog = false
            trades = trades.slice(-1)
          }
          for (const trade of trades) handlers.onTrade(trade)
        },
        onStatus: (status) => handlers.onStatus({ id: 'hyperliquid', label: 'Hyperliquid', assets, ...status }),
      })
      socket.start()
    },
    stop() {
      socket?.stop()
      socket = null
    },
  }
}
