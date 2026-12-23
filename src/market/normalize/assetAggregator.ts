import { clamp, emaAlpha } from '../../lib/math'
import type { AssetId, AssetMetrics, NormMetrics, RawMetrics, Trade } from '../types'
import { PriceOutlierFilter } from './outlierFilter'
import { RollingNormalizer, RollingWindow } from './rolling'

export interface AggregatorConfig {
  /** Length of one metrics tick. All windows below are expressed in wall-clock ms. */
  tickMs: number
  /** An asset with no accepted trade for this long is stale. */
  staleAfterMs: number
  /** Window for volume and trade frequency. */
  flowWindowMs: number
  /** Window for buy and sell volume. Longer, because a few prints can flip a short one. */
  imbalanceWindowMs: number
  /** Look-back for the short-term price change. */
  changeWindowMs: number
  /** Window for the standard deviation of returns. */
  volatilityWindowMs: number
  /** Time constants of the momentum EMAs. */
  fastEmaMs: number
  slowEmaMs: number
  /** History length used as the normalization baseline. */
  baselineMs: number
  /** Baseline history needed before normalized values leave neutral. */
  warmupMs: number
  /** Smoothing time constant applied to every normalized metric. */
  smoothingMs: number
}

export const DEFAULT_AGGREGATOR_CONFIG: AggregatorConfig = {
  tickMs: 500,
  staleAfterMs: 30_000,
  flowWindowMs: 10_000,
  imbalanceWindowMs: 30_000,
  changeWindowMs: 10_000,
  volatilityWindowMs: 30_000,
  fastEmaMs: 5_000,
  slowEmaMs: 30_000,
  baselineMs: 300_000,
  warmupMs: 15_000,
  smoothingMs: 1_500,
}

const ZERO_RAW: RawMetrics = {
  priceChangeBps: 0,
  momentumBps: 0,
  volatilityBps: 0,
  volumePerSec: 0,
  buyPerSec: 0,
  sellPerSec: 0,
  tradesPerSec: 0,
  imbalance: 0,
}

/** Where normalized metrics rest when there is no information. */
const NEUTRAL_NORM: NormMetrics = {
  priceChange: 0,
  momentum: 0,
  volatility: 0.5,
  volume: 0.5,
  frequency: 0.5,
  imbalance: 0,
  activity: 0.5,
}

/** Where normalized metrics decay to while an asset is stale: no activity at all. */
const SILENT_NORM: NormMetrics = {
  priceChange: 0,
  momentum: 0,
  volatility: 0,
  volume: 0,
  frequency: 0,
  imbalance: 0,
  activity: 0,
}

/**
 * Turns the raw trade stream of one asset into rolling metrics.
 *
 * Trades are accumulated into the current tick bucket by `addTrade`; `tick`
 * closes the bucket and recomputes raw, normalized and smoothed metrics.
 * The class never reads the clock itself, which keeps it fully deterministic.
 */
export class AssetAggregator {
  readonly asset: AssetId
  private readonly config: AggregatorConfig
  private readonly filter = new PriceOutlierFilter()

  // Open bucket.
  private bucketBuy = 0
  private bucketSell = 0
  private bucketCount = 0

  /** Totals of the tick closed last. */
  closed = { buy: 0, sell: 0, count: 0 }

  // Closed buckets.
  private readonly flowTicks: number
  private readonly buy: RollingWindow
  private readonly sell: RollingWindow
  private readonly counts: RollingWindow
  private readonly closes: RollingWindow
  private readonly returns: RollingWindow

  private readonly normVolume: RollingNormalizer
  private readonly normFrequency: RollingNormalizer
  private readonly normVolatility: RollingNormalizer
  private readonly normMomentum: RollingNormalizer
  private readonly normChange: RollingNormalizer

  private price: number | null = null
  private lastTradeAt: number | null = null
  private emaFast: number | null = null
  private emaSlow: number | null = null
  private smoothed: NormMetrics = { ...NEUTRAL_NORM }
  private raw: RawMetrics = { ...ZERO_RAW }

  constructor(asset: AssetId, config: AggregatorConfig = DEFAULT_AGGREGATOR_CONFIG) {
    this.asset = asset
    this.config = config
    const ticks = (ms: number) => Math.max(1, Math.round(ms / config.tickMs))
    const flow = ticks(config.flowWindowMs)
    this.flowTicks = flow
    this.buy = new RollingWindow(Math.max(flow, ticks(config.imbalanceWindowMs)))
    this.sell = new RollingWindow(this.buy.capacity)
    this.counts = new RollingWindow(flow)
    this.closes = new RollingWindow(ticks(config.changeWindowMs) + 1)
    this.returns = new RollingWindow(ticks(config.volatilityWindowMs))
    const normalizer = () =>
      new RollingNormalizer({ capacity: ticks(config.baselineMs), warmup: ticks(config.warmupMs) })
    this.normVolume = normalizer()
    this.normFrequency = normalizer()
    this.normVolatility = normalizer()
    this.normMomentum = normalizer()
    this.normChange = normalizer()
  }

  /** Returns false when the trade was rejected by the outlier filter. */
  addTrade(trade: Trade, receivedAt: number): boolean {
    if (!this.filter.accept(trade.price, trade.size)) return false
    const notional = trade.price * trade.size
    if (trade.side === 'buy') this.bucketBuy += notional
    else this.bucketSell += notional
    this.bucketCount++
    this.price = trade.price
    this.lastTradeAt = receivedAt
    return true
  }

  /** Closes the current bucket. Call exactly once per `tickMs`. */
  tick(now: number): AssetMetrics {
    const { config } = this
    const stale = this.lastTradeAt === null || now - this.lastTradeAt > config.staleAfterMs

    this.buy.push(this.bucketBuy)
    this.sell.push(this.bucketSell)
    this.counts.push(this.bucketCount)
    this.closed = { buy: this.bucketBuy, sell: this.bucketSell, count: this.bucketCount }
    this.bucketBuy = 0
    this.bucketSell = 0
    this.bucketCount = 0

    if (this.price !== null) {
      const previous = this.closes.fromEnd(0)
      this.closes.push(this.price)
      this.returns.push(previous === undefined ? 0 : Math.log(this.price / previous))
      const fastAlpha = emaAlpha(config.tickMs, config.fastEmaMs)
      const slowAlpha = emaAlpha(config.tickMs, config.slowEmaMs)
      this.emaFast = this.emaFast === null ? this.price : this.emaFast + (this.price - this.emaFast) * fastAlpha
      this.emaSlow = this.emaSlow === null ? this.price : this.emaSlow + (this.price - this.emaSlow) * slowAlpha
    }

    this.raw = this.computeRaw()

    let target: NormMetrics
    if (stale) {
      // No fresh data: do not feed the baselines, and let the outputs fade to silence.
      target = SILENT_NORM
    } else {
      const volume = this.normVolume.unsigned(Math.log1p(this.raw.volumePerSec))
      const frequency = this.normFrequency.unsigned(Math.log1p(this.raw.tradesPerSec))
      target = {
        priceChange: this.normChange.signed(this.raw.priceChangeBps),
        momentum: this.normMomentum.signed(this.raw.momentumBps),
        volatility: this.normVolatility.unsigned(Math.log1p(this.raw.volatilityBps)),
        volume,
        frequency,
        imbalance: clamp(this.raw.imbalance, -1, 1),
        activity: (volume + frequency) / 2,
      }
    }

    const alpha = emaAlpha(config.tickMs, config.smoothingMs)
    const s = this.smoothed
    this.smoothed = {
      priceChange: s.priceChange + (target.priceChange - s.priceChange) * alpha,
      momentum: s.momentum + (target.momentum - s.momentum) * alpha,
      volatility: s.volatility + (target.volatility - s.volatility) * alpha,
      volume: s.volume + (target.volume - s.volume) * alpha,
      frequency: s.frequency + (target.frequency - s.frequency) * alpha,
      imbalance: s.imbalance + (target.imbalance - s.imbalance) * alpha,
      activity: s.activity + (target.activity - s.activity) * alpha,
    }

    return {
      asset: this.asset,
      price: this.price,
      lastTradeAt: this.lastTradeAt,
      stale,
      rejected: this.filter.rejected,
      raw: this.raw,
      norm: this.smoothed,
    }
  }

  reset(): void {
    this.filter.reset()
    this.bucketBuy = 0
    this.bucketSell = 0
    this.bucketCount = 0
    for (const window of [this.buy, this.sell, this.counts, this.closes, this.returns]) window.clear()
    for (const n of [this.normVolume, this.normFrequency, this.normVolatility, this.normMomentum, this.normChange]) n.reset()
    this.price = null
    this.lastTradeAt = null
    this.emaFast = null
    this.emaSlow = null
    this.smoothed = { ...NEUTRAL_NORM }
    this.raw = { ...ZERO_RAW }
  }

  private computeRaw(): RawMetrics {
    const flowSec = (this.counts.length * this.config.tickMs) / 1000
    const sideSec = (this.buy.length * this.config.tickMs) / 1000
    if (flowSec === 0 || this.price === null) return { ...ZERO_RAW }
    const buy = this.buy.sum()
    const sell = this.sell.sum()
    const total = buy + sell
    const oldest = this.closes.fromEnd(this.closes.length - 1) ?? this.price
    const momentum =
      this.emaFast !== null && this.emaSlow !== null && this.emaSlow > 0 ? (this.emaFast / this.emaSlow - 1) * 1e4 : 0
    return {
      priceChangeBps: Math.log(this.price / oldest) * 1e4,
      momentumBps: momentum,
      volatilityBps: this.returns.std() * 1e4,
      volumePerSec: (this.buy.sum(this.flowTicks) + this.sell.sum(this.flowTicks)) / flowSec,
      buyPerSec: buy / sideSec,
      sellPerSec: sell / sideSec,
      tradesPerSec: this.counts.sum() / flowSec,
      imbalance: total > 0 ? (buy - sell) / total : 0,
    }
  }
}
