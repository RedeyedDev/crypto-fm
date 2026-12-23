import { clamp } from '../lib/math'
import { DEFAULT_AGGREGATOR_CONFIG } from './normalize/assetAggregator'
import type { AggregatorConfig } from './normalize/assetAggregator'
import { MarketAggregator } from './normalize/marketAggregator'
import { createBinanceProvider } from './providers/binance'
import { createBinanceBookProvider } from './providers/binanceBook'
import { createHyperliquidProvider } from './providers/hyperliquid'
import { createHyperliquidBookProvider } from './providers/hyperliquidBook'
import type { ScenarioId } from './providers/scenarios'
import { createSimulationProvider } from './providers/simulation'
import type { SentimentConfig } from './sentiment/config'
import type { BookReading } from './sentiment/types'
import type { MarketDataProvider, MarketMode, MarketSnapshot, OrderBookProvider, ProviderStatus } from './types'

export interface MarketFeedOptions {
  config?: AggregatorConfig
  sentiment?: SentimentConfig
  createLiveProviders?: () => MarketDataProvider[]
  /** Defaults to the venues' books, or to none when the live providers are replaced. */
  createLiveBooks?: () => OrderBookProvider[]
  createSimulationProvider?: (scenario: ScenarioId) => MarketDataProvider
  now?: () => number
}

const MAX_CATCH_UP_TICKS = 20

type SnapshotListener = (snapshot: MarketSnapshot) => void
type StatusListener = (statuses: ProviderStatus[]) => void

/**
 * Owns the providers for the selected mode and turns their trades into a
 * steady stream of snapshots on its own timer, independent of audio.
 *
 * The mode only ever changes through `setMode`. A failing live connection is
 * reported as such; it is never papered over with simulated data.
 */
export class MarketFeed {
  private readonly config: AggregatorConfig
  private readonly aggregator: MarketAggregator
  private readonly now: () => number
  private readonly liveFactory: () => MarketDataProvider[]
  private readonly booksFactory: () => OrderBookProvider[]
  private readonly simulationFactory: (scenario: ScenarioId) => MarketDataProvider

  private currentMode: MarketMode = 'live'
  private scenario: ScenarioId = 'free'
  private providers: MarketDataProvider[] = []
  private books: OrderBookProvider[] = []
  private statuses: ProviderStatus[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private lastTickAt = 0
  private readonly snapshotListeners = new Set<SnapshotListener>()
  private readonly statusListeners = new Set<StatusListener>()
  /** Bumped on every mode switch so late callbacks from stopped providers are dropped. */
  private generation = 0

  constructor(options: MarketFeedOptions = {}) {
    this.config = options.config ?? DEFAULT_AGGREGATOR_CONFIG
    this.aggregator = new MarketAggregator(this.config, options.sentiment)
    this.now = options.now ?? Date.now
    this.liveFactory = options.createLiveProviders ?? (() => [createBinanceProvider(), createHyperliquidProvider()])
    this.booksFactory =
      options.createLiveBooks ??
      (options.createLiveProviders ? () => [] : () => [createBinanceBookProvider(), createHyperliquidBookProvider()])
    this.simulationFactory = options.createSimulationProvider ?? ((scenario) => createSimulationProvider({ scenario }))
  }

  get mode(): MarketMode {
    return this.currentMode
  }

  get running(): boolean {
    return this.timer !== null
  }

  getStatuses(): ProviderStatus[] {
    return this.statuses
  }

  onSnapshot(listener: SnapshotListener): () => void {
    this.snapshotListeners.add(listener)
    return () => this.snapshotListeners.delete(listener)
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  start(mode: MarketMode = this.currentMode): void {
    this.currentMode = mode
    this.startProviders()
    if (!this.timer) {
      this.lastTickAt = this.now()
      this.timer = setInterval(() => this.tick(), this.config.tickMs)
    }
  }

  stop(): void {
    this.stopProviders()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** Switches between live and simulated data. History never carries over between modes. */
  setMode(mode: MarketMode): void {
    if (mode === this.currentMode && this.providers.length > 0) return
    this.currentMode = mode
    if (this.timer) this.startProviders()
  }

  /** Chooses what the simulated market does. A running simulation starts over with it. */
  setScenario(scenario: ScenarioId): void {
    if (scenario === this.scenario) return
    this.scenario = scenario
    if (this.timer && this.currentMode === 'simulation') this.startProviders()
  }

  private startProviders(): void {
    this.stopProviders()
    this.aggregator.reset()
    const generation = ++this.generation
    this.providers = this.currentMode === 'live' ? this.liveFactory() : [this.simulationFactory(this.scenario)]
    this.statuses = this.providers.map((p) => ({
      id: p.id,
      label: p.label,
      assets: p.assets,
      state: 'connecting',
      attempt: 0,
      lastMessageAt: null,
      retryAt: null,
    }))
    this.emitStatuses()
    const onBook = (reading: BookReading) => {
      if (generation === this.generation) this.aggregator.setBook(reading, this.now())
    }
    for (const provider of this.providers) {
      provider.start({
        onBook,
        onTrade: (trade) => {
          if (generation === this.generation) this.aggregator.addTrade(trade, this.now())
        },
        onStatus: (status) => {
          if (generation !== this.generation) return
          this.statuses = this.statuses.map((s) => (s.id === status.id ? status : s))
          this.emitStatuses()
        },
      })
    }
    this.books = this.currentMode === 'live' ? this.booksFactory() : []
    for (const book of this.books) book.start(onBook)
  }

  private stopProviders(): void {
    this.generation++
    for (const provider of [...this.providers, ...this.books]) provider.stop()
    this.providers = []
    this.books = []
    this.statuses = []
  }

  private tick(): void {
    const now = this.now()
    const { tickMs } = this.config
    // Background tabs get throttled timers. The rolling windows are counted in ticks,
    // so close every tick that is due and publish only the latest result.
    const due = clamp(Math.round((now - this.lastTickAt) / tickMs), 1, MAX_CATCH_UP_TICKS)
    let snapshot = this.aggregator.tick(now - (due - 1) * tickMs, this.currentMode)
    for (let i = due - 2; i >= 0; i--) snapshot = this.aggregator.tick(now - i * tickMs, this.currentMode)
    this.lastTickAt = now
    for (const listener of this.snapshotListeners) listener(snapshot)
  }

  private emitStatuses(): void {
    for (const listener of this.statusListeners) listener(this.statuses)
  }
}
