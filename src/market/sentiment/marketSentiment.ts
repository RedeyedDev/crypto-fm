import { clamp01, lerp } from '../../lib/math'
import { ASSETS } from '../types'
import type { AssetId, MarketMode } from '../types'
import { AssetSentimentTracker } from './assetSentiment'
import type { AssetTick } from './assetSentiment'
import type { SentimentConfig } from './config'
import { SENTIMENT_WINDOWS } from './types'
import type { AssetSentiment, MarketSentiment, SentimentReading, SentimentWindow } from './types'

/** Weighted mean over the assets with fresh trades; the weights of the others are redistributed. */
export function aggregateSentiment(
  assets: Record<AssetId, AssetSentiment>,
  config: Pick<SentimentConfig, 'assetWeights' | 'quorum' | 'energyFastShare'>,
): MarketSentiment {
  const { assetWeights, quorum, energyFastShare } = config
  const fresh = ASSETS.filter((id) => assets[id].available)
  const weight = fresh.reduce((sum, id) => sum + assetWeights[id], 0)
  const coverage = weight / ASSETS.reduce((sum, id) => sum + assetWeights[id], 0)
  const strength = quorum > 0 ? clamp01(coverage / quorum) : 1

  const windows = Object.fromEntries(
    SENTIMENT_WINDOWS.map((window) => {
      const mean = (key: keyof SentimentReading) =>
        weight > 0 ? fresh.reduce((sum, id) => sum + assets[id].windows[window][key] * assetWeights[id], 0) / weight : 0
      return [window, { mood: mean('mood') * strength, energy: mean('energy'), confidence: mean('confidence') }]
    }),
  ) as Record<SentimentWindow, SentimentReading>

  return {
    mood: windows.medium.mood,
    energy: lerp(windows.medium.energy, windows.fast.energy, energyFastShare),
    windows,
    assets,
    coverage,
  }
}

/** Tracks all assets and combines them into the global market sentiment. */
export class SentimentTracker {
  private readonly config: SentimentConfig
  private readonly trackers: Record<AssetId, AssetSentimentTracker>

  constructor(config: SentimentConfig, tickMs: number) {
    this.config = config
    this.trackers = Object.fromEntries(
      ASSETS.map((id) => [id, new AssetSentimentTracker(id, config, tickMs)]),
    ) as Record<AssetId, AssetSentimentTracker>
  }

  tick(ticks: Record<AssetId, AssetTick>, mode: MarketMode): MarketSentiment {
    const references = this.config.references[mode]
    const assets = Object.fromEntries(
      ASSETS.map((id) => [id, this.trackers[id].tick(ticks[id], references[id])]),
    ) as Record<AssetId, AssetSentiment>
    return aggregateSentiment(assets, this.config)
  }

  reset(): void {
    for (const id of ASSETS) this.trackers[id].reset()
  }
}
