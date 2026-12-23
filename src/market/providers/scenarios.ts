import type { AssetId } from '../types'

/** A market regime: drift and volatility are in basis points per second / per √second. */
export interface Regime {
  drift: number
  volatility: number
  /** Multiple of the asset's usual trade rate. 0 = no trades. */
  rateScale: number
  /** -1 (only aggressive sells) to 1 (only aggressive buys). */
  buyBias: number
}

export const SCENARIO_IDS = [
  'free',
  'slowDecline',
  'sellOff',
  'sideways',
  'accumulation',
  'rally',
  'reversals',
  'bookOnly',
  'outage',
] as const
export type ScenarioId = (typeof SCENARIO_IDS)[number]

export interface Scenario {
  label: string
  /** What the listener should hear, and why. */
  description: string
  /** Undefined for the free market, which changes its regime at random. */
  regime?: (elapsedMs: number, asset: AssetId) => Regime
  /** Displayed order book imbalance, -1..1. Null = no book. Follows the trades unless given. */
  book?: (elapsedMs: number) => number | null
  /** True while the simulated connection is down. */
  offline?: (elapsedMs: number) => boolean
}

const DECLINE: Regime = { drift: -0.03, volatility: 0.35, rateScale: 0.4, buyBias: -0.2 }
const SELL_OFF: Regime = { drift: -1, volatility: 3.5, rateScale: 4, buyBias: -0.6 }
const SIDEWAYS: Regime = { drift: 0, volatility: 0.6, rateScale: 0.7, buyBias: 0 }

const mirror = (regime: Regime): Regime => ({ ...regime, drift: -regime.drift, buyBias: -regime.buyBias })

const REVERSAL_MS = 20_000
const OUTAGE_FROM_MS = 180_000
const OUTAGE_TO_MS = 270_000

/** Market situations that always unfold in the same way, for listening and for the tests. */
export const SCENARIOS: Record<ScenarioId, Scenario> = {
  free: { label: 'Free market', description: 'Calm, trends and bursts in random order.' },
  slowDecline: {
    label: 'Slow decline',
    description: 'Steady selling in a quiet market. Turns to Melancholy at low energy.',
    regime: () => DECLINE,
  },
  sellOff: {
    label: 'Sell-off',
    description: 'Heavy selling with high volatility. Turns to Despair at high energy.',
    regime: () => SELL_OFF,
  },
  sideways: {
    label: 'Sideways',
    description: 'Buyers and sellers in balance. Stays Neutral.',
    regime: () => SIDEWAYS,
  },
  accumulation: {
    label: 'Accumulation',
    description: 'Steady buying in a quiet market. Turns to Optimism at low energy.',
    regime: () => mirror(DECLINE),
  },
  rally: {
    label: 'Rally',
    description: 'Heavy buying with high volatility. Turns to Euphoria at high energy.',
    regime: () => mirror(SELL_OFF),
  },
  reversals: {
    label: 'Short reversals',
    description: 'Pressure flips every 20 seconds. Accents react, the mood stays Neutral.',
    regime: (elapsed) => {
      const buying = Math.floor(elapsed / REVERSAL_MS) % 2 === 0
      return { drift: buying ? 0.8 : -0.8, volatility: 1.2, rateScale: 1.5, buyBias: buying ? 0.6 : -0.6 }
    },
  },
  bookOnly: {
    label: 'Bids without trades',
    description: 'A wall of bids, but balanced trades. Displayed orders alone do not lift the mood.',
    regime: () => SIDEWAYS,
    book: () => 0.8,
  },
  outage: {
    label: 'Connection loss',
    description: 'Selling, then 90 seconds without data after three minutes. The mood holds and recovers.',
    regime: () => ({ ...DECLINE, buyBias: -0.25, rateScale: 0.8 }),
    offline: (elapsed) => elapsed >= OUTAGE_FROM_MS && elapsed < OUTAGE_TO_MS,
  },
}
