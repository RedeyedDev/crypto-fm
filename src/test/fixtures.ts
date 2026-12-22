import { ASSETS } from '../market/types'
import type { AssetId, AssetMetrics, MarketSnapshot, NormMetrics, RawMetrics } from '../market/types'
import { INSTRUMENTS } from '../music/types'
import type { InstrumentDrive, InstrumentId, MusicParams } from '../music/types'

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

export interface SnapshotOverride {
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
  }
}

export function makeDrive(override: Partial<InstrumentDrive> = {}): InstrumentDrive {
  return { energy: 0.5, bias: 0, color: 0.5, presence: 1, level: 2, direction: 0, colorLevel: 1, ...override }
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
    ...rest,
    drives: Object.fromEntries(
      INSTRUMENTS.map((id) => [id, makeDrive({ ...allDrives, ...drives?.[id] })]),
    ) as Record<InstrumentId, InstrumentDrive>,
  }
}
