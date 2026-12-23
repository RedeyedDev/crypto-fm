import type { AssetId, MarketMode } from '../types'
import type { SentimentWindow } from './types'

/** What a normal moment looks like for one asset. Energy and price moves are measured against it. */
export interface ActivityReference {
  /** Traded notional per second (quote currency). */
  volumePerSec: number
  tradesPerSec: number
  /** Root mean square of 5-second log returns, in basis points. */
  volatilityBps: number
}

export interface WindowConfig {
  lengthMs: number
  /** Time constant of the exponential smoothing applied to the result. */
  smoothingMs: number
  /** Fresh data needed before the window is fully trusted. */
  warmupMs: number
  /** Trade imbalance (0..1) that counts as strong pressure. Long windows average out, so theirs is smaller. */
  imbalanceScale: number
}

export interface SentimentConfig {
  /** Shares of the mood. Signals that are missing hand their share to the others. */
  moodWeights: { trades: number; momentum: number; book: number }
  energyWeights: { volatility: number; volume: number; frequency: number }
  windows: Record<SentimentWindow, WindowConfig>
  /** Price move that counts as strong, in typical moves for the length of the window. */
  momentumScale: number
  /** Book imbalance (0..1) that counts as strong. */
  bookScale: number
  bookSmoothingMs: number
  /** A book without an update for this long is ignored. Depends on how often the venue sends one. */
  bookStaleAfterMs: Record<AssetId, number>
  /** Width of the energy scale: e^spread times the reference reads as about 88 of 100. */
  energySpread: number
  /** Share of the fast window in Market Energy, so a burst is felt before it fills five minutes. */
  energyFastShare: number
  assetWeights: Record<AssetId, number>
  /**
   * Share of the total asset weight needed for a full-strength mood. Below it the mood
   * is scaled down, so one small coin that is left alone cannot speak for the market.
   */
  quorum: number
  references: Record<MarketMode, Record<AssetId, ActivityReference>>
  /** How far the references follow the asset's own recent level (0 = fixed), and how quickly. */
  referenceAdaptation: number
  referenceAdaptationMs: number
}

/**
 * Live references: medians of public Binance and Hyperliquid data over several days
 * in December 2026. They only need the right order of magnitude, because the scale
 * is logarithmic and adapts slowly.
 */
const LIVE: Record<AssetId, ActivityReference> = {
  BTC: { volumePerSec: 7_400, tradesPerSec: 13, volatilityBps: 1.7 },
  ETH: { volumePerSec: 3_700, tradesPerSec: 7, volatilityBps: 1.85 },
  SOL: { volumePerSec: 1_250, tradesPerSec: 1.3, volatilityBps: 2.2 },
  HYPE: { volumePerSec: 1_700, tradesPerSec: 2.7, volatilityBps: 2.9 },
  DOGE: { volumePerSec: 190, tradesPerSec: 0.7, volatilityBps: 2.1 },
}

/** The `normal` regime of the simulation (see `providers/simulation.ts`). */
const SIMULATION: Record<AssetId, ActivityReference> = {
  BTC: { volumePerSec: 55_000, tradesPerSec: 22, volatilityBps: 2.2 },
  ETH: { volumePerSec: 24_000, tradesPerSec: 16, volatilityBps: 2.2 },
  SOL: { volumePerSec: 9_900, tradesPerSec: 11, volatilityBps: 2.2 },
  HYPE: { volumePerSec: 4_200, tradesPerSec: 6, volatilityBps: 2.2 },
  DOGE: { volumePerSec: 3_600, tradesPerSec: 9, volatilityBps: 2.2 },
}

export const DEFAULT_SENTIMENT_CONFIG: SentimentConfig = {
  moodWeights: { trades: 0.6, momentum: 0.25, book: 0.15 },
  energyWeights: { volatility: 0.4, volume: 0.35, frequency: 0.25 },
  windows: {
    fast: { lengthMs: 30_000, smoothingMs: 3_000, warmupMs: 15_000, imbalanceScale: 0.6 },
    medium: { lengthMs: 300_000, smoothingMs: 10_000, warmupMs: 45_000, imbalanceScale: 0.35 },
    slow: { lengthMs: 900_000, smoothingMs: 30_000, warmupMs: 180_000, imbalanceScale: 0.25 },
  },
  momentumScale: 1,
  bookScale: 0.35,
  bookSmoothingMs: 5_000,
  // Binance sends an update every second. Hyperliquid was measured at one about every 18 s (December 2026).
  bookStaleAfterMs: { BTC: 10_000, ETH: 10_000, SOL: 10_000, HYPE: 45_000, DOGE: 10_000 },
  energySpread: 0.9,
  energyFastShare: 0.4,
  assetWeights: { BTC: 0.35, ETH: 0.25, SOL: 0.15, HYPE: 0.125, DOGE: 0.125 },
  quorum: 0.5,
  references: { live: LIVE, simulation: SIMULATION },
  referenceAdaptation: 0.35,
  referenceAdaptationMs: 1_200_000,
}
