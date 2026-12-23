/** Shared market-data types. Nothing in this folder knows about music or audio. */

import type { BookReading, MarketSentiment } from './sentiment/types'

export const ASSETS = ['BTC', 'ETH', 'SOL', 'HYPE', 'DOGE'] as const
export type AssetId = (typeof ASSETS)[number]

export type TradeSide = 'buy' | 'sell'

/** One executed trade, normalized across venues. `side` is the aggressor (taker) side. */
export interface Trade {
  asset: AssetId
  price: number
  size: number
  side: TradeSide
  /** Exchange timestamp in ms. Informational only; staleness uses local receive time. */
  time: number
}

export type MarketMode = 'live' | 'simulation'
export type ProviderId = 'binance' | 'hyperliquid' | 'simulation'

/**
 * idle         – not started
 * connecting   – first connection attempt in flight
 * open         – socket open (data may still be absent, see per-asset staleness)
 * reconnecting – connection lost, waiting for the next attempt
 */
export type ConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting'

export interface ProviderStatus {
  id: ProviderId
  label: string
  assets: readonly AssetId[]
  state: ConnectionState
  /** Consecutive failed attempts since the last healthy connection. */
  attempt: number
  /** Local time (ms) of the last message from the venue. */
  lastMessageAt: number | null
  /** Local time (ms) of the next reconnection attempt, when reconnecting. */
  retryAt: number | null
}

export interface ProviderHandlers {
  onTrade(trade: Trade): void
  onStatus(status: ProviderStatus): void
  /** Only the simulation reports books here. Live books have providers of their own. */
  onBook?(reading: BookReading): void
}

/** A source of trades. Live venues and the simulation implement the same contract. */
export interface MarketDataProvider {
  readonly id: ProviderId
  readonly label: string
  readonly assets: readonly AssetId[]
  start(handlers: ProviderHandlers): void
  stop(): void
}

/** A source of order book imbalance, independent of the trade feeds. */
export interface OrderBookProvider {
  readonly label: string
  readonly assets: readonly AssetId[]
  start(onReading: (reading: BookReading) => void): void
  stop(): void
}

/** Rolling metrics in natural units, exactly as shown in the UI. */
export interface RawMetrics {
  /** Log return over the short window, in basis points. */
  priceChangeBps: number
  /** Fast EMA vs slow EMA of price, in basis points. */
  momentumBps: number
  /** Standard deviation of per-tick log returns, in basis points. */
  volatilityBps: number
  /** Traded notional per second (quote currency). */
  volumePerSec: number
  /** Buyer- and seller-initiated notional per second, over a longer window than the volume. */
  buyPerSec: number
  sellPerSec: number
  tradesPerSec: number
  /** (buy - sell) / (buy + sell), in [-1, 1]. */
  imbalance: number
}

/**
 * The same metrics after rolling normalization and smoothing.
 * Unsigned values are in [0, 1] with 0.5 meaning "typical for the recent window";
 * signed values are in [-1, 1] with 0 meaning neutral.
 */
export interface NormMetrics {
  priceChange: number
  momentum: number
  volatility: number
  volume: number
  frequency: number
  imbalance: number
  /** Blend of volume and trade frequency. */
  activity: number
}

export interface AssetMetrics {
  asset: AssetId
  price: number | null
  /** Local time (ms) of the last accepted trade. */
  lastTradeAt: number | null
  /** True when no accepted trade arrived within the stale threshold. */
  stale: boolean
  /** Trades rejected by the outlier filter since the last reset. */
  rejected: number
  raw: RawMetrics
  norm: NormMetrics
}

export interface GlobalMetrics {
  /** True when every asset is stale. */
  stale: boolean
  raw: { volumePerSec: number; volatilityBps: number; imbalance: number }
  norm: { volume: number; volatility: number; imbalance: number }
}

export interface MarketSnapshot {
  time: number
  mode: MarketMode
  assets: Record<AssetId, AssetMetrics>
  global: GlobalMetrics
  /** Mood and Energy, per asset and for the market as a whole. */
  sentiment: MarketSentiment
}
