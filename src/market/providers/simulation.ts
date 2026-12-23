import { createRng, hashSeed } from '../../lib/rng'
import type { Rng } from '../../lib/rng'
import { clamp } from '../../lib/math'
import type { BookReading } from '../sentiment/types'
import { ASSETS } from '../types'
import type { AssetId, MarketDataProvider, ProviderHandlers, Trade } from '../types'
import { SCENARIOS } from './scenarios'
import type { Regime, Scenario, ScenarioId } from './scenarios'

/**
 * Synthetic market for offline demos and tests.
 *
 * This provider is only ever started when the user explicitly selects Simulation
 * mode, and everything it produces is labeled as simulated in the UI. Starting
 * prices are deliberately round numbers so they cannot be mistaken for quotes.
 */

interface AssetModel {
  price: number
  /** Baseline trades per second. */
  rate: number
  /** Typical notional of one trade (quote currency). */
  notional: number
}

const MODELS: Record<AssetId, AssetModel> = {
  BTC: { price: 60_000, rate: 22, notional: 2_500 },
  ETH: { price: 3_000, rate: 16, notional: 1_500 },
  SOL: { price: 150, rate: 11, notional: 900 },
  HYPE: { price: 30, rate: 6, notional: 700 },
  DOGE: { price: 0.15, rate: 9, notional: 400 },
}

const REGIMES: readonly Regime[] = [
  { drift: 0, volatility: 0.5, rateScale: 0.45, buyBias: 0 }, // calm
  { drift: 0, volatility: 0.9, rateScale: 1, buyBias: 0 }, // normal
  { drift: 1.4, volatility: 1.1, rateScale: 1.5, buyBias: 0.45 }, // trend up
  { drift: -1.4, volatility: 1.1, rateScale: 1.5, buyBias: -0.45 }, // trend down
  { drift: 0.6, volatility: 3.5, rateScale: 3.2, buyBias: 0.25 }, // burst, bid
  { drift: -0.6, volatility: 3.5, rateScale: 3.2, buyBias: -0.25 }, // burst, offered
]

interface AssetState {
  price: number
  regime: Regime
  /** Simulated time (ms) at which this asset picks a new regime. */
  until: number
}

export interface SimulationOptions {
  seed?: number
  scenario?: ScenarioId
  /** Simulation step in ms. */
  intervalMs?: number
  now?: () => number
}

/** Knuth's Poisson sampler; `mean` stays small here so this is cheap. */
function poisson(mean: number, rng: Rng): number {
  const limit = Math.exp(-mean)
  let k = 0
  let p = 1
  do {
    k++
    p *= rng.next()
  } while (p > limit)
  return k - 1
}

/** Pure simulation core, separated from timers so tests can step it directly. */
export class MarketSimulation {
  private readonly rng: Rng
  /** Separate stream, so the books do not change the trades. */
  private readonly bookRng: Rng
  private readonly scenario: Scenario
  private readonly state: Record<AssetId, AssetState>
  private marketRegime: Regime = REGIMES[1]
  private marketUntil = 0
  private elapsed = 0

  constructor(seed = 1, scenario: ScenarioId = 'free') {
    this.rng = createRng(seed)
    this.bookRng = createRng(hashSeed(seed, 1))
    this.scenario = SCENARIOS[scenario]
    this.state = Object.fromEntries(
      ASSETS.map((id) => [id, { price: MODELS[id].price, regime: REGIMES[1], until: 0 }]),
    ) as Record<AssetId, AssetState>
  }

  /** True while the scenario simulates a lost connection. */
  get offline(): boolean {
    return this.scenario.offline?.(this.elapsed) ?? false
  }

  /** The books as displayed now: they lean with the trades, with noise, unless the scenario says otherwise. */
  books(): BookReading[] {
    return ASSETS.map((asset) => {
      const lean = this.scenario.book ? this.scenario.book(this.elapsed) : this.state[asset].regime.buyBias * 0.5
      if (lean === null || this.offline) return { asset, state: 'unavailable', imbalance: null }
      return { asset, state: 'live', imbalance: clamp(lean + this.bookRng.gauss() * 0.15, -1, 1) }
    })
  }

  /** Advances the simulation by `dtMs` and returns the trades printed in that step. */
  step(dtMs: number, timestamp: number): Trade[] {
    const { rng } = this
    const dt = dtMs / 1000
    this.elapsed += dtMs
    if (this.elapsed >= this.marketUntil) {
      this.marketRegime = rng.pick(REGIMES)
      this.marketUntil = this.elapsed + 8_000 + rng.next() * 14_000
    }

    const trades: Trade[] = []
    for (const asset of ASSETS) {
      const model = MODELS[asset]
      const s = this.state[asset]
      if (this.scenario.regime) {
        s.regime = this.scenario.regime(this.elapsed, asset)
      } else if (this.elapsed >= s.until) {
        // Assets mostly follow the shared market regime but regularly do their own thing.
        s.regime = rng.chance(0.55) ? this.marketRegime : rng.pick(REGIMES)
        s.until = this.elapsed + 5_000 + rng.next() * 12_000
      }
      const { drift, volatility, rateScale, buyBias } = s.regime
      s.price *= Math.exp((drift * dt + volatility * Math.sqrt(dt) * rng.gauss()) / 1e4)

      const count = poisson(model.rate * rateScale * dt, rng)
      for (let i = 0; i < count; i++) {
        const side = rng.chance(0.5 + 0.5 * buyBias) ? 'buy' : 'sell'
        const price = s.price * (1 + (rng.next() - 0.5) * 4e-5)
        // Log-normal sizes: many small prints, a few large ones.
        const notional = model.notional * Math.exp(rng.gauss() * 0.9 - 0.4)
        trades.push({ asset, price, size: notional / price, side, time: timestamp })
      }
    }
    return this.offline ? [] : trades
  }
}

export function createSimulationProvider(options: SimulationOptions = {}): MarketDataProvider {
  const intervalMs = options.intervalMs ?? 100
  const now = options.now ?? Date.now
  let timer: ReturnType<typeof setInterval> | null = null

  return {
    id: 'simulation',
    label: 'Simulation',
    assets: ASSETS,
    start(handlers: ProviderHandlers) {
      if (timer) clearInterval(timer)
      const simulation = new MarketSimulation(options.seed ?? 1, options.scenario)
      const publish = () => {
        handlers.onStatus({
          id: 'simulation',
          label: 'Simulation',
          assets: ASSETS,
          state: simulation.offline ? 'reconnecting' : 'open',
          attempt: simulation.offline ? 1 : 0,
          lastMessageAt: now(),
          retryAt: null,
        })
        for (const reading of simulation.books()) handlers.onBook?.(reading)
      }
      publish()
      let steps = 0
      timer = setInterval(() => {
        for (const trade of simulation.step(intervalMs, now())) handlers.onTrade(trade)
        if (++steps % 10 === 0) publish()
      }, intervalMs)
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
