import { emaAlpha } from '../../lib/math'
import { ASSETS } from '../types'
import type { AssetId, AssetMetrics, GlobalMetrics, MarketMode, MarketSnapshot, Trade } from '../types'
import { AssetAggregator, DEFAULT_AGGREGATOR_CONFIG } from './assetAggregator'
import type { AggregatorConfig } from './assetAggregator'
import { RollingNormalizer } from './rolling'

/**
 * Combines the per-asset aggregators into one market snapshot and derives the
 * market-wide metrics: total volume, average volatility and overall buy/sell
 * imbalance. Stale assets are excluded from the market-wide numbers.
 */
export class MarketAggregator {
  private readonly config: AggregatorConfig
  private readonly assets: Record<AssetId, AssetAggregator>
  private readonly normVolume: RollingNormalizer
  private readonly normVolatility: RollingNormalizer
  private smoothed = { volume: 0.5, volatility: 0.5, imbalance: 0 }

  constructor(config: AggregatorConfig = DEFAULT_AGGREGATOR_CONFIG) {
    this.config = config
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

  tick(now: number, mode: MarketMode): MarketSnapshot {
    const metrics = Object.fromEntries(ASSETS.map((id) => [id, this.assets[id].tick(now)])) as Record<
      AssetId,
      AssetMetrics
    >
    return { time: now, mode, assets: metrics, global: this.computeGlobal(metrics) }
  }

  reset(): void {
    for (const id of ASSETS) this.assets[id].reset()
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
