import { emaAlpha } from '../../lib/math'
import type { AssetTick } from '../sentiment/assetSentiment'
import { DEFAULT_SENTIMENT_CONFIG } from '../sentiment/config'
import type { SentimentConfig } from '../sentiment/config'
import { SentimentTracker } from '../sentiment/marketSentiment'
import type { BookReading } from '../sentiment/types'
import { ASSETS } from '../types'
import type { AssetId, AssetMetrics, GlobalMetrics, MarketMode, MarketSnapshot, Trade } from '../types'
import { AssetAggregator, DEFAULT_AGGREGATOR_CONFIG } from './assetAggregator'
import type { AggregatorConfig } from './assetAggregator'
import { RollingNormalizer } from './rolling'

/**
 * Combines the per-asset aggregators into one market snapshot and derives the
 * market-wide metrics: total volume, average volatility, overall buy/sell
 * imbalance and the market sentiment. Stale assets are excluded from the
 * market-wide numbers.
 */
export class MarketAggregator {
  private readonly config: AggregatorConfig
  private readonly assets: Record<AssetId, AssetAggregator>
  private readonly normVolume: RollingNormalizer
  private readonly normVolatility: RollingNormalizer
  private readonly sentimentConfig: SentimentConfig
  private readonly sentiment: SentimentTracker
  private readonly books = new Map<AssetId, { reading: BookReading; receivedAt: number }>()
  private smoothed = { volume: 0.5, volatility: 0.5, imbalance: 0 }

  constructor(
    config: AggregatorConfig = DEFAULT_AGGREGATOR_CONFIG,
    sentimentConfig: SentimentConfig = DEFAULT_SENTIMENT_CONFIG,
  ) {
    this.config = config
    this.sentimentConfig = sentimentConfig
    this.sentiment = new SentimentTracker(sentimentConfig, config.tickMs)
    this.assets = Object.fromEntries(ASSETS.map((id) => [id, new AssetAggregator(id, config)])) as Record<
      AssetId,
      AssetAggregator
    >
    const ticks = (ms: number) => Math.max(1, Math.round(ms / config.tickMs))
    const normalizer = () =>
      new RollingNormalizer({ capacity: ticks(config.baselineMs), warmup: ticks(config.warmupMs) })
    this.normVolume = normalizer()
    this.normVolatility = normalizer()
  }

  addTrade(trade: Trade, receivedAt: number): boolean {
    return this.assets[trade.asset].addTrade(trade, receivedAt)
  }

  setBook(reading: BookReading, receivedAt: number): void {
    this.books.set(reading.asset, { reading, receivedAt })
  }

  tick(now: number, mode: MarketMode): MarketSnapshot {
    const metrics = Object.fromEntries(ASSETS.map((id) => [id, this.assets[id].tick(now)])) as Record<
      AssetId,
      AssetMetrics
    >
    const ticks = Object.fromEntries(
      ASSETS.map((id): [AssetId, AssetTick] => {
        const { price, stale } = metrics[id]
        return [id, { ...this.assets[id].closed, price, stale, book: this.bookAt(id, now) }]
      }),
    ) as Record<AssetId, AssetTick>
    return {
      time: now,
      mode,
      assets: metrics,
      global: this.computeGlobal(metrics),
      sentiment: this.sentiment.tick(ticks, mode),
    }
  }

  private bookAt(asset: AssetId, now: number): AssetTick['book'] {
    const book = this.books.get(asset)
    if (!book) return { state: 'none', imbalance: null }
    const { state, imbalance } = book.reading
    if (state === 'live' && now - book.receivedAt > this.sentimentConfig.bookStaleAfterMs[asset]) {
      return { state: 'stale', imbalance: null }
    }
    return { state, imbalance }
  }

  reset(): void {
    for (const id of ASSETS) this.assets[id].reset()
    this.sentiment.reset()
    this.books.clear()
    this.normVolume.reset()
    this.normVolatility.reset()
    this.smoothed = { volume: 0.5, volatility: 0.5, imbalance: 0 }
  }

  private computeGlobal(metrics: Record<AssetId, AssetMetrics>): GlobalMetrics {
    const fresh = ASSETS.map((id) => metrics[id]).filter((m) => !m.stale)
    const stale = fresh.length === 0

    let volume = 0
    let buy = 0
    let sell = 0
    let volatility = 0
    for (const m of fresh) {
      volume += m.raw.volumePerSec
      buy += m.raw.buyPerSec
      sell += m.raw.sellPerSec
      volatility += m.raw.volatilityBps
    }
    const raw = {
      volumePerSec: volume,
      volatilityBps: stale ? 0 : volatility / fresh.length,
      imbalance: buy + sell > 0 ? (buy - sell) / (buy + sell) : 0,
    }

    const target = stale
      ? { volume: 0, volatility: 0, imbalance: 0 }
      : {
          volume: this.normVolume.unsigned(Math.log1p(raw.volumePerSec)),
          volatility: this.normVolatility.unsigned(Math.log1p(raw.volatilityBps)),
          imbalance: raw.imbalance,
        }
    const alpha = emaAlpha(this.config.tickMs, this.config.smoothingMs)
    const s = this.smoothed
    this.smoothed = {
      volume: s.volume + (target.volume - s.volume) * alpha,
      volatility: s.volatility + (target.volatility - s.volatility) * alpha,
      imbalance: s.imbalance + (target.imbalance - s.imbalance) * alpha,
    }
    return { stale, raw, norm: this.smoothed }
  }
}
