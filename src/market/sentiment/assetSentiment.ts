import { clamp, clamp01, emaAlpha, lerp } from '../../lib/math'
import { RollingWindow } from '../normalize/rolling'
import type { AssetId } from '../types'
import type { ActivityReference, SentimentConfig } from './config'
import { SENTIMENT_WINDOWS } from './types'
import type { AssetSentiment, BookState, MoodSignals, SentimentReading, SentimentWindow } from './types'

/** One closed metrics tick of an asset, after the outlier filter. */
export interface AssetTick {
  buy: number
  sell: number
  count: number
  price: number | null
  stale: boolean
  book: { state: BookState; imbalance: number | null }
}

/** Returns are measured over this span, long enough to look past the bid-ask bounce. */
const RETURN_MS = 5_000

/** Executed aggressive buying against selling, -1..1. Null when nothing was traded. */
export function tradeImbalance(buyVolume: number, sellVolume: number): number | null {
  const total = buyVolume + sellVolume
  return total > 0 ? (buyVolume - sellVolume) / total : null
}

/**
 * Weighted mean of the signals that exist, -1..1. The share of a missing signal goes to
 * the others. The order book only ever supports executed trades: without them it is ignored.
 */
export function combineMood(signals: MoodSignals, weights: SentimentConfig['moodWeights']): number {
  const { trades, momentum } = signals
  const book = trades === null ? null : signals.book
  let sum = 0
  let total = 0
  for (const [value, weight] of [
    [trades, weights.trades],
    [momentum, weights.momentum],
    [book, weights.book],
  ] as const) {
    if (value === null) continue
    sum += value * weight
    total += weight
  }
  return total > 0 ? clamp(sum / total, -1, 1) : 0
}

/** Position of `value` on a logarithmic scale around `reference`: 0.5 is normal. */
export function intensity(value: number, reference: number, spread: number): number {
  if (!(value > 0)) return 0
  return clamp01(0.5 + 0.5 * Math.tanh(Math.log(value / reference) / spread))
}

interface WindowState {
  ticks: number
  warmup: number
  alpha: number
  mood: number | null
  energy: number | null
}

type Quantity = 'volume' | 'frequency' | 'volatility'

/** Turns the ticks of one asset into Mood and Energy for the three windows. Reads no clock. */
export class AssetSentimentTracker {
  readonly asset: AssetId
  private readonly config: SentimentConfig
  private readonly tickMs: number
  private readonly returnTicks: number

  private readonly buy: RollingWindow
  private readonly sell: RollingWindow
  private readonly counts: RollingWindow
  /** Log returns per tick. */
  private readonly returns: RollingWindow
  /** Squared 5-second returns. */
  private readonly variance: RollingWindow
  /** 1 for every tick with fresh data. */
  private readonly active: RollingWindow
  private readonly book: RollingWindow
  private readonly bookActive: RollingWindow

  private windows!: Record<SentimentWindow, WindowState>
  private lastPrice: number | null = null
  private wasStale = true
  private bookLevel: number | null = null
  /** Slow averages of the logarithm of each activity measure. */
  private readonly usual: Record<Quantity, number | null> = { volume: null, frequency: null, volatility: null }

  constructor(asset: AssetId, config: SentimentConfig, tickMs: number) {
    this.asset = asset
    this.config = config
    this.tickMs = tickMs
    this.returnTicks = this.ticks(RETURN_MS)
    const longest = this.ticks(Math.max(...SENTIMENT_WINDOWS.map((id) => config.windows[id].lengthMs)))
    const window = () => new RollingWindow(longest)
    this.buy = window()
    this.sell = window()
    this.counts = window()
    this.returns = window()
    this.variance = window()
    this.active = window()
    this.book = window()
    this.bookActive = window()
    this.reset()
  }

  reset(): void {
    for (const w of [this.buy, this.sell, this.counts, this.returns, this.variance, this.active, this.book, this.bookActive]) {
      w.clear()
    }
    this.windows = Object.fromEntries(
      SENTIMENT_WINDOWS.map((id) => {
        const { lengthMs, warmupMs, smoothingMs } = this.config.windows[id]
        const state: WindowState = {
          ticks: this.ticks(lengthMs),
          warmup: this.ticks(warmupMs),
          alpha: emaAlpha(this.tickMs, smoothingMs),
          mood: null,
          energy: null,
        }
        return [id, state]
      }),
    ) as Record<SentimentWindow, WindowState>
    this.lastPrice = null
    this.wasStale = true
    this.bookLevel = null
    this.usual.volume = this.usual.frequency = this.usual.volatility = null
  }

  /** Closes one tick. Time passes for the windows even while the asset is stale. */
  tick(input: AssetTick, reference: ActivityReference): AssetSentiment {
    const { price, stale } = input
    // A price that moved while the feed was down says nothing about pressure now.
    const known = !stale && !this.wasStale && price !== null && this.lastPrice !== null
    this.returns.push(known ? Math.log(price / (this.lastPrice as number)) : 0)
    this.lastPrice = price
    this.wasStale = stale

    this.buy.push(input.buy)
    this.sell.push(input.sell)
    this.counts.push(input.count)
    this.active.push(stale ? 0 : 1)
    const recent = this.returns.sum(this.returnTicks)
    this.variance.push(stale ? 0 : recent * recent)
    this.pushBook(input.book.state === 'live' ? input.book.imbalance : null)

    const typical = stale ? reference : this.adapt(reference)
    let signals: MoodSignals = { trades: null, momentum: null, book: null }
    const windows = {} as Record<SentimentWindow, SentimentReading>
    for (const id of SENTIMENT_WINDOWS) {
      const state = this.windows[id]
      const activeTicks = this.active.sum(state.ticks)
      if (!stale && activeTicks > 0) {
        const own = this.signals(id, state.ticks, typical)
        if (id === 'medium') signals = own
        const mood = combineMood(own, this.config.moodWeights)
        const energy = this.energy(state.ticks, activeTicks, typical)
        state.mood = state.mood === null ? mood : state.mood + (mood - state.mood) * state.alpha
        state.energy = state.energy === null ? energy : state.energy + (energy - state.energy) * state.alpha
      }
      const confidence = clamp01(activeTicks / state.warmup)
      windows[id] = {
        mood: (state.mood ?? 0) * confidence * 100,
        energy: lerp(0.5, state.energy ?? 0.5, confidence) * 100,
        confidence,
      }
    }
    return { asset: this.asset, available: !stale, windows, signals, book: input.book.state }
  }

  private signals(id: SentimentWindow, ticks: number, typical: ActivityReference): MoodSignals {
    const { windows, momentumScale, bookScale } = this.config
    const flow = tradeImbalance(this.buy.sum(ticks), this.sell.sum(ticks))
    // Random moves grow with the square root of time; a real trend grows faster.
    const usualMove = (typical.volatilityBps / 1e4) * Math.sqrt(ticks / this.returnTicks)
    const bookTicks = this.bookActive.sum(ticks)
    const book = this.bookLevel === null || bookTicks === 0 ? null : this.book.sum(ticks) / bookTicks
    return {
      trades: flow === null ? null : Math.tanh(flow / windows[id].imbalanceScale),
      momentum: Math.tanh(this.returns.sum(ticks) / (usualMove * momentumScale)),
      book: book === null ? null : Math.tanh(book / bookScale),
    }
  }

  private energy(ticks: number, activeTicks: number, typical: ActivityReference): number {
    const { energyWeights: w, energySpread: spread } = this.config
    const now = this.activity(ticks, activeTicks)
    const total = w.volatility + w.volume + w.frequency
    return (
      (w.volatility * intensity(now.volatilityBps, typical.volatilityBps, spread) +
        w.volume * intensity(now.volumePerSec, typical.volumePerSec, spread) +
        w.frequency * intensity(now.tradesPerSec, typical.tradesPerSec, spread)) /
      total
    )
  }

  private activity(ticks: number, activeTicks: number): ActivityReference {
    const seconds = (activeTicks * this.tickMs) / 1000
    return {
      volumePerSec: (this.buy.sum(ticks) + this.sell.sum(ticks)) / seconds,
      tradesPerSec: this.counts.sum(ticks) / seconds,
      volatilityBps: Math.sqrt(this.variance.sum(ticks) / activeTicks) * 1e4,
    }
  }

  /** Lets the references drift towards the asset's own level, so they cannot become outdated. */
  private adapt(reference: ActivityReference): ActivityReference {
    const { referenceAdaptation: share, referenceAdaptationMs, windows } = this.config
    const ticks = this.ticks(windows.fast.lengthMs)
    const activeTicks = this.active.sum(ticks)
    if (activeTicks < ticks) return reference
    const now = this.activity(ticks, activeTicks)
    const alpha = emaAlpha(this.tickMs, referenceAdaptationMs)
    const follow = (key: Quantity, value: number, anchor: number): number => {
      const start = Math.log(anchor)
      const previous = this.usual[key] ?? start
      const next = value > 0 ? previous + (Math.log(value) - previous) * alpha : previous
      this.usual[key] = next
      return Math.exp(start + (next - start) * share)
    }
    return {
      volumePerSec: follow('volume', now.volumePerSec, reference.volumePerSec),
      tradesPerSec: follow('frequency', now.tradesPerSec, reference.tradesPerSec),
      volatilityBps: follow('volatility', now.volatilityBps, reference.volatilityBps),
    }
  }

  /** Displayed orders come and go within seconds, so only a persistent lean gets through. */
  private pushBook(imbalance: number | null): void {
    if (imbalance === null) {
      this.bookLevel = null
    } else {
      const alpha = emaAlpha(this.tickMs, this.config.bookSmoothingMs)
      this.bookLevel = this.bookLevel === null ? imbalance : this.bookLevel + (imbalance - this.bookLevel) * alpha
    }
    this.book.push(this.bookLevel ?? 0)
    this.bookActive.push(this.bookLevel === null ? 0 : 1)
  }

  private ticks(ms: number): number {
    return Math.max(1, Math.round(ms / this.tickMs))
  }
}
