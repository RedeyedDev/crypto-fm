import { DEFAULT_SENTIMENT_CONFIG } from '../market/sentiment/config'
import { aggregateSentiment } from '../market/sentiment/marketSentiment'
import { SENTIMENT_WINDOWS } from '../market/sentiment/types'
import type { AssetSentiment, MarketSentiment, SentimentReading, SentimentWindow } from '../market/sentiment/types'
import { ASSETS } from '../market/types'
import type { AssetId, AssetMetrics, MarketSnapshot, NormMetrics, RawMetrics } from '../market/types'
import { INSTRUMENTS } from '../music/types'
import type { InstrumentDrive, InstrumentId, MoodParams, MusicParams } from '../music/types'

/** Test builders for market snapshots and music parameters. */

const RAW: RawMetrics = {
  priceChangeBps: 0,
  momentumBps: 0,
  volatilityBps: 1,
  volumePerSec: 10_000,
  buyPerSec: 5_000,
  sellPerSec: 5_000,
  tradesPerSec: 10,
  imbalance: 0,
}

const NORM: NormMetrics = {
  priceChange: 0,
  momentum: 0,
  volatility: 0.5,
  volume: 0.5,
  frequency: 0.5,
  imbalance: 0,
  activity: 0.5,
}

export interface AssetOverride {
  stale?: boolean
  raw?: Partial<RawMetrics>
  norm?: Partial<NormMetrics>
}

export function makeAsset(asset: AssetId, override: AssetOverride = {}): AssetMetrics {
  return {
    asset,
    price: 100,
    lastTradeAt: 0,
    stale: override.stale ?? false,
    rejected: 0,
    raw: { ...RAW, ...override.raw },
    norm: { ...NORM, ...override.norm },
  }
}

export type SentimentOverride = Partial<SentimentReading> & {
  windows?: Partial<Record<SentimentWindow, Partial<SentimentReading>>>
  available?: boolean
  book?: AssetSentiment['book']
}

/** Every asset feels the same, so the global numbers equal the ones given here. */
export function makeSentiment(override: SentimentOverride = {}): MarketSentiment {
  const { windows: own = {}, available = true, book = 'live', ...all } = override
  const windows = Object.fromEntries(
    SENTIMENT_WINDOWS.map((id) => [id, { mood: 0, energy: 50, confidence: 1, ...all, ...own[id] }]),
  ) as Record<SentimentWindow, SentimentReading>
  const assets = Object.fromEntries(
    ASSETS.map((asset): [AssetId, AssetSentiment] => [
      asset,
      { asset, available, windows, signals: { trades: 0, momentum: 0, book: 0 }, book },
    ]),
  ) as Record<AssetId, AssetSentiment>
  return aggregateSentiment(assets, DEFAULT_SENTIMENT_CONFIG)
}

export interface SnapshotOverride {
  sentiment?: SentimentOverride
  time?: number
  mode?: MarketSnapshot['mode']
  assets?: Partial<Record<AssetId, AssetOverride>>
  global?: { stale?: boolean; volume?: number; volatility?: number; imbalance?: number }
}

export function makeSnapshot(override: SnapshotOverride = {}): MarketSnapshot {
  const g = override.global ?? {}
  return {
    time: override.time ?? 0,
    mode: override.mode ?? 'simulation',
    assets: Object.fromEntries(ASSETS.map((id) => [id, makeAsset(id, override.assets?.[id])])) as Record<
      AssetId,
      AssetMetrics
    >,
    global: {
      stale: g.stale ?? false,
      raw: { volumePerSec: 50_000, volatilityBps: 1, imbalance: (g.imbalance ?? 0) / 2 },
      norm: { volume: g.volume ?? 0.5, volatility: g.volatility ?? 0.5, imbalance: g.imbalance ?? 0 },
    },
    sentiment: makeSentiment({ available: !g.stale, ...override.sentiment }),
  }
}

export function makeDrive(override: Partial<InstrumentDrive> = {}): InstrumentDrive {
  return { energy: 0.5, bias: 0, color: 0.5, presence: 1, level: 2, direction: 0, colorLevel: 1, ...override }
}

export function makeMood(override: Partial<MoodParams> = {}): MoodParams {
  return { emotion: 'neutral', mood: 0, energy: 0.5, energyLevel: 2, surge: 0, development: 0, followMode: true, vibe: 'pop', ...override }
}

export interface ParamsOverride extends Partial<Omit<MusicParams, 'drives'>> {
  drives?: Partial<Record<InstrumentId, Partial<InstrumentDrive>>>
  /** Applied to every instrument before the per-instrument overrides. */
  allDrives?: Partial<InstrumentDrive>
}

export function makeParams(override: ParamsOverride = {}): MusicParams {
  const { drives, allDrives, ...rest } = override
  return {
    bpm: 124,
    density: 0.5,
    filter: 0.5,
    tension: 0,
    tensionLevel: 0,
    stereo: 0,
    mood: null,
    ...rest,
    drives: Object.fromEntries(
      INSTRUMENTS.map((id) => [id, makeDrive({ ...allDrives, ...drives?.[id] })]),
    ) as Record<InstrumentId, InstrumentDrive>,
  }
}
