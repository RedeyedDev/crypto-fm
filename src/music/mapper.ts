import { formatBps, formatHz, formatRate, formatRatio, formatUsd } from '../lib/format'
import { clamp, clamp01, emaAlpha, lerp } from '../lib/math'
import type { AssetId, AssetMetrics, MarketMode, MarketSnapshot } from '../market/types'
import {
  arpOctaves,
  describeProgression,
  filterCutoff,
  leadNoteCount,
  leadSpan,
  openHatsEnabled,
  percFillsEnabled,
  progressionFor,
} from './derive'
import type { PresetDefinition } from './presets/types'
import { BPM_AUTO_SLEW_PER_SEC, BPM_MANUAL_SLEW_PER_SEC, clampBpm, nextBpm } from './safety'
import { INSTRUMENT_LABELS, INSTRUMENT_SOURCES, INSTRUMENTS, LEVELS, TENSION_LEVELS } from './types'
import type { InstrumentDrive, InstrumentId, MusicParams, Sensitivity } from './types'

/**
 * Market → music mapping.
 *
 * The mapper turns a normalized market snapshot into musical parameters. It is
 * deterministic: it never reads the clock or a random source, so the same
 * sequence of snapshots always yields the same parameters and the same events.
 *
 * | Data source            | Musical parameter                    |
 * | ---------------------- | ------------------------------------ |
 * | BTC momentum           | Bassline                             |
 * | ETH price changes      | Lead melody                          |
 * | SOL volatility         | Arpeggiator                          |
 * | HYPE trading activity  | Percussion                           |
 * | DOGE trade frequency   | Hi-hats and accents                  |
 * | Total trading volume   | Rhythmic density                     |
 * | Market volatility      | Filter modulation and tempo          |
 * | Buy/sell imbalance     | Stereo movement and musical tension  |
 */

/** One entry of the transparency log: the input metric and what it changed. */
export interface MappingEvent {
  id: number
  time: number
  mode: MarketMode
  /** Data source: an asset symbol or "MARKET". */
  source: string
  metric: string
  /** The input metric in natural units, e.g. "+3.2 bps". */
  value: string
  /** The same input after normalization and sensitivity. */
  norm: number
  direction: 'up' | 'down'
  /** The musical parameter that changed. */
  target: string
  effect: string
  /** Pattern changes are applied at the next 4-bar phrase boundary. */
  timing: 'now' | 'next phrase'
}

export interface MapperSettings {
  preset: PresetDefinition
  sensitivity: Sensitivity
  /** When true the tempo follows market volatility; otherwise `manualBpm` is used. */
  bpmAuto: boolean
  manualBpm: number
}

export interface MapperOutput {
  params: MusicParams
  events: MappingEvent[]
}

/** Raw imbalance rarely exceeds ±0.5, so it is amplified before use. */
const IMBALANCE_GAIN = 2
const SMOOTHING_MS = 1_500
/** A pattern choice stays for at least this long, so the music and the log never flutter. */
const HOLD_MS = 6_000
const PRESENCE_MS = 2_500

const scaleUnsigned = (value: number, sensitivity: number): number => clamp01(0.5 + (value - 0.5) * sensitivity)
const scaleSigned = (value: number, sensitivity: number): number => clamp(value * sensitivity, -1, 1)

/** Quantizes 0..1 into `levels` steps; a boundary must be passed by `hysteresis` to switch. */
export function quantizeLevel(value: number, previous: number, levels: number, hysteresis = 0.04): number {
  const scaled = clamp01(value) * levels
  const margin = hysteresis * levels
  let level = clamp(Math.round(previous), 0, levels - 1)
  while (level < levels - 1 && scaled > level + 1 + margin) level++
  while (level > 0 && scaled < level - margin) level--
  return level
}

/** Three-state direction with hysteresis around ±0.2. */
export function quantizeDirection(value: number, previous: -1 | 0 | 1): -1 | 0 | 1 {
  if (previous === 1) return value < -0.2 ? -1 : value < 0.08 ? 0 : 1
  if (previous === -1) return value > 0.2 ? 1 : value > -0.08 ? 0 : -1
  return value > 0.2 ? 1 : value < -0.2 ? -1 : 0
}

interface DriveTarget {
  energy: number
  bias: number
  color: number
}

interface EventDraft {
  source: string
  metric: string
  value: string
  norm: number
  direction: 'up' | 'down'
  target: string
  effect: string
  timing: 'now' | 'next phrase'
}

const CONTOUR = { '-1': 'falling', '0': 'level', '1': 'rising' } as const
const ARP_ORDER = { '-1': 'down', '0': 'up-down', '1': 'up' } as const

function neutralDrive(): InstrumentDrive {
  return { energy: 0.5, bias: 0, color: 0.5, presence: 0, level: 2, direction: 0, colorLevel: 1 }
}

/** Parameters before any market data has arrived: mid-range tempo, every channel silent. */
export function idleParams(preset: PresetDefinition): MusicParams {
  return {
    bpm: clampBpm(lerp(preset.bpmRange[0], preset.bpmRange[1], 0.5), preset.bpmRange),
    density: 0.5,
    filter: 0.5,
    tension: 0,
    tensionLevel: 0,
    stereo: 0,
    drives: Object.fromEntries(INSTRUMENTS.map((id) => [id, neutralDrive()])) as Record<InstrumentId, InstrumentDrive>,
  }
}

export class MarketMapper {
  private settings: MapperSettings
  private initialized = false
  private nextEventId = 1

  private drives: Record<InstrumentId, InstrumentDrive>
  private stale: Record<InstrumentId, boolean>
  private density = 0.5
  private filter = 0.5
  private stereo = 0
  private tension = 0
  private densityLevel = 2
  private filterLevel = 2
  private tensionLevel = 0
  private stereoSide: -1 | 0 | 1 = 0
  /** Mapper time in ms, advanced by `update`. */
  private elapsed = 0
  private readonly changedAt = new Map<string, number>()
  private bpm: number

  constructor(settings: MapperSettings) {
    this.settings = settings
    const idle = idleParams(settings.preset)
    this.bpm = idle.bpm
    this.drives = idle.drives
    this.stale = Object.fromEntries(INSTRUMENTS.map((id) => [id, true])) as Record<InstrumentId, boolean>
  }

  /** Loading a preset jumps straight to its tempo range instead of crawling there. */
  setPreset(preset: PresetDefinition): void {
    this.settings = { ...this.settings, preset }
    this.bpm = clampBpm(this.targetBpm(), preset.bpmRange)
  }

  setSensitivity(sensitivity: Sensitivity): void {
    this.settings = { ...this.settings, sensitivity }
  }

  setTempo(bpmAuto: boolean, manualBpm: number): void {
    this.settings = { ...this.settings, bpmAuto, manualBpm }
  }

  /** Forgets all smoothing state (used when the data source changes). */
  reset(): void {
    this.initialized = false
  }

  update(snapshot: MarketSnapshot, dtMs: number): MapperOutput {
    const { preset, sensitivity: s } = this.settings
    const assets = snapshot.assets
    const global = snapshot.global
    const first = !this.initialized
    this.elapsed += dtMs
    const drafts: EventDraft[] = []

    // --- 1. Targets -------------------------------------------------------
    const density = scaleUnsigned(global.norm.volume, s.density)
    const filter = scaleUnsigned(global.norm.volatility, s.filterTempo)
    const imbalance = scaleSigned(global.norm.imbalance * IMBALANCE_GAIN, s.stereoTension)

    const btcMomentum = scaleSigned(assets.BTC.norm.momentum, s.bass)
    const ethChange = scaleSigned(assets.ETH.norm.priceChange, s.lead)
    const hypePressure = scaleSigned(assets.HYPE.norm.imbalance * IMBALANCE_GAIN, s.perc)

    const targets: Record<InstrumentId, DriveTarget> = {
      bass: {
        energy: Math.abs(btcMomentum),
        bias: btcMomentum,
        color: scaleUnsigned(assets.BTC.norm.volatility, s.bass),
      },
      lead: {
        energy: Math.abs(ethChange),
        bias: ethChange,
        color: scaleUnsigned(assets.ETH.norm.volatility, s.lead),
      },
      arp: {
        energy: scaleUnsigned(assets.SOL.norm.volatility, s.arp),
        bias: scaleSigned(assets.SOL.norm.priceChange, s.arp),
        color: scaleUnsigned(assets.SOL.norm.volume, s.arp),
      },
      perc: {
        // Buying pressure pushes the percussion harder on top of raw activity.
        energy: clamp01(scaleUnsigned(assets.HYPE.norm.activity, s.perc) + 0.2 * Math.max(0, hypePressure)),
        bias: hypePressure,
        color: scaleUnsigned(assets.HYPE.norm.volatility, s.perc),
      },
      hats: {
        energy: scaleUnsigned(assets.DOGE.norm.frequency, s.hats),
        bias: scaleSigned(assets.DOGE.norm.imbalance * IMBALANCE_GAIN, s.hats),
        color: scaleUnsigned(assets.DOGE.norm.volume, s.hats),
      },
      atmos: { energy: density, bias: imbalance, color: filter },
    }

    // --- 2. Gradual transitions -------------------------------------------
    const alpha = first ? 1 : emaAlpha(dtMs, SMOOTHING_MS)
    const presenceAlpha = first ? 1 : emaAlpha(dtMs, PRESENCE_MS)
    this.density += (density - this.density) * alpha
    this.filter += (filter - this.filter) * alpha
    this.stereo += (imbalance - this.stereo) * alpha
    this.tension = Math.abs(this.stereo)

    const drives = {} as Record<InstrumentId, InstrumentDrive>
    for (const id of INSTRUMENTS) {
      const previous = this.drives[id]
      const target = targets[id]
      const source = INSTRUMENT_SOURCES[id]
      const isStale = source === 'MARKET' ? global.stale : assets[source].stale
      const energy = previous.energy + (target.energy - previous.energy) * alpha
      const bias = previous.bias + (target.bias - previous.bias) * alpha
      const color = previous.color + (target.color - previous.color) * alpha
      const presence = previous.presence + ((isStale ? 0 : 1) - previous.presence) * presenceAlpha

      // --- 3. Quantization with hysteresis --------------------------------
      // While a source is stale its last pattern choices are held, not re-derived from decaying values.
      const level = isStale
        ? previous.level
        : this.hold(`${id}.level`, previous.level, first, (from) => quantizeLevel(energy, from ?? Math.floor(energy * LEVELS), LEVELS))
      const direction = isStale
        ? previous.direction
        : this.hold(`${id}.direction`, previous.direction, first, (from) => quantizeDirection(bias, from ?? 0))
      const colorLevel = isStale
        ? previous.colorLevel
        : this.hold(`${id}.color`, previous.colorLevel, first, (from) => quantizeLevel(color, from ?? Math.floor(color * 3), 3) as 0 | 1 | 2)

      drives[id] = { energy, bias, color, presence, level, direction, colorLevel }

      if (!first) {
        if (isStale !== this.stale[id]) drafts.push(this.staleEvent(id, isStale))
        if (!isStale && source !== 'MARKET') {
          this.describeInstrument(id, assets[source], previous, drives[id], drafts)
        }
      }
      this.stale[id] = isStale
    }
    this.drives = drives

    // --- 4. Market-wide parameters ----------------------------------------
    const densityLevel = this.hold('density', this.densityLevel, first, (from) =>
      quantizeLevel(this.density, from ?? Math.floor(this.density * LEVELS), LEVELS),
    )
    const filterLevel = this.hold('filter', this.filterLevel, first, (from) =>
      quantizeLevel(this.filter, from ?? Math.floor(this.filter * LEVELS), LEVELS),
    )
    const tensionLevel = this.hold('tension', this.tensionLevel, first, (from) =>
      quantizeLevel(this.tension, from ?? Math.floor(this.tension * TENSION_LEVELS), TENSION_LEVELS),
    )
    const stereoSide = this.hold('stereo', this.stereoSide, first, (from) => quantizeDirection(this.stereo, from ?? 0))

    const bpmTarget = this.targetBpm()
    this.bpm = first
      ? clampBpm(bpmTarget, preset.bpmRange)
      : nextBpm(
          this.bpm,
          bpmTarget,
          preset.bpmRange,
          dtMs,
          this.settings.bpmAuto ? BPM_AUTO_SLEW_PER_SEC : BPM_MANUAL_SLEW_PER_SEC,
        )

    if (!first && !global.stale) {
      if (densityLevel !== this.densityLevel) {
        drafts.push({
          source: 'MARKET',
          metric: 'total volume',
          value: `${formatUsd(global.raw.volumePerSec)}/s`,
          norm: this.density,
          direction: densityLevel > this.densityLevel ? 'up' : 'down',
          target: 'Rhythmic density',
          effect: `density ${Math.round(this.density * 100)}% · level ${densityLevel + 1}/${LEVELS}`,
          timing: 'now',
        })
      }
      if (filterLevel !== this.filterLevel) {
        const cutoff = formatHz(filterCutoff(preset, this.filter))
        const tempo = this.settings.bpmAuto ? ` · tempo → ${bpmTarget.toFixed(1)} BPM` : ''
        drafts.push({
          source: 'MARKET',
          metric: 'volatility',
          value: formatBps(global.raw.volatilityBps, false),
          norm: this.filter,
          direction: filterLevel > this.filterLevel ? 'up' : 'down',
          target: 'Filter and tempo',
          effect: `filter ${cutoff}${tempo}`,
          timing: 'now',
        })
      }
      if (tensionLevel !== this.tensionLevel) {
        drafts.push({
          source: 'MARKET',
          metric: 'buy/sell imbalance',
          value: formatRatio(global.raw.imbalance),
          norm: this.stereo,
          direction: tensionLevel > this.tensionLevel ? 'up' : 'down',
          target: 'Musical tension',
          effect: `tension ${tensionLevel + 1}/${TENSION_LEVELS} · chords ${describeProgression(progressionFor(preset, tensionLevel))}`,
          timing: 'next phrase',
        })
      }
      if (stereoSide !== this.stereoSide) {
        const side = stereoSide === 1 ? 'leans right (buyers)' : stereoSide === -1 ? 'leans left (sellers)' : 'centred'
        drafts.push({
          source: 'MARKET',
          metric: 'buy/sell imbalance',
          value: formatRatio(global.raw.imbalance),
          norm: this.stereo,
          direction: stereoSide > this.stereoSide ? 'up' : 'down',
          target: 'Stereo movement',
          effect: `stereo field ${side}`,
          timing: 'now',
        })
      }
    }
    this.densityLevel = densityLevel
    this.filterLevel = filterLevel
    this.tensionLevel = tensionLevel
    this.stereoSide = stereoSide
    this.initialized = true

    const params: MusicParams = {
      bpm: this.bpm,
      density: this.density,
      filter: this.filter,
      tension: this.tension,
      tensionLevel,
      stereo: this.stereo,
      drives,
    }
    const events = drafts.map((draft) => ({
      ...draft,
      id: this.nextEventId++,
      time: snapshot.time,
      mode: snapshot.mode,
    }))
    return { params, events }
  }

  /**
   * Re-quantizes a pattern choice, unless it changed less than HOLD_MS ago.
   * On the first update there is no previous choice, so `quantize` gets null.
   */
  private hold<T extends number>(key: string, previous: T, first: boolean, quantize: (from: T | null) => T): T {
    if (first) return quantize(null)
    if (this.elapsed - (this.changedAt.get(key) ?? -Infinity) < HOLD_MS) return previous
    const next = quantize(previous)
    if (next !== previous) this.changedAt.set(key, this.elapsed)
    return next
  }

  private targetBpm(): number {
    const { preset, bpmAuto, manualBpm } = this.settings
    const target = bpmAuto ? lerp(preset.bpmRange[0], preset.bpmRange[1], this.filter) : manualBpm
    return clampBpm(target, preset.bpmRange)
  }

  private staleEvent(id: InstrumentId, isStale: boolean): EventDraft {
    const source = INSTRUMENT_SOURCES[id]
    return {
      source,
      metric: 'data feed',
      value: isStale ? 'no fresh trades' : 'trades arriving',
      norm: isStale ? 0 : 1,
      direction: isStale ? 'down' : 'up',
      target: INSTRUMENT_LABELS[id],
      effect: isStale ? 'fades out until data returns' : 'fades in',
      timing: 'now',
    }
  }

  /** Adds an event for every audible change of one asset-driven instrument. */
  private describeInstrument(
    id: InstrumentId,
    metrics: AssetMetrics,
    before: InstrumentDrive,
    after: InstrumentDrive,
    out: EventDraft[],
  ): void {
    const { preset } = this.settings
    const source: AssetId = metrics.asset
    const raw = metrics.raw
    const target = INSTRUMENT_LABELS[id]
    const push = (metric: string, value: string, norm: number, rising: boolean, effect: string) =>
      out.push({ source, metric, value, norm, direction: rising ? 'up' : 'down', target, effect, timing: 'next phrase' })

    const levelChanged = after.level !== before.level
    const directionChanged = after.direction !== before.direction
    const colorChanged = after.colorLevel !== before.colorLevel
    const levelUp = after.level > before.level
    const colorUp = after.colorLevel > before.colorLevel
    const tag = `${after.level + 1}/${LEVELS}`

    switch (id) {
      case 'bass': {
        const momentum = formatBps(raw.momentumBps)
        if (levelChanged) {
          const notes = preset.bass.rhythms[after.level].length
          push('momentum', momentum, after.bias, levelUp, `bassline variation ${tag} · up to ${notes} notes per bar`)
        }
        if (directionChanged) {
          push('momentum', momentum, after.bias, after.direction > before.direction, `bassline contour ${CONTOUR[after.direction]}`)
        }
        if (colorChanged && (after.colorLevel === 2) !== (before.colorLevel === 2)) {
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, colorUp ? 'bass adds octave jumps' : 'bass drops octave jumps')
        }
        break
      }
      case 'lead': {
        const change = formatBps(raw.priceChangeBps)
        if (levelChanged) {
          push('price change', change, after.bias, levelUp, `melody ${leadNoteCount(preset, after.level)} notes per motif`)
        }
        if (directionChanged) {
          push('price change', change, after.bias, after.direction > before.direction, `melody contour ${CONTOUR[after.direction]}`)
        }
        if (colorChanged) {
          const span = leadSpan(preset, after.colorLevel)
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, `melody range ${colorUp ? 'expanded' : 'narrowed'} to ${span} scale steps`)
        }
        break
      }
      case 'arp': {
        if (levelChanged) {
          const notes = preset.arp.gates[after.level].filter((g) => g > 0).length
          push('volatility', formatBps(raw.volatilityBps, false), after.energy, levelUp, `arpeggiator rate ${tag} · up to ${notes} notes per bar`)
        }
        if (directionChanged) {
          push('price change', formatBps(raw.priceChangeBps), after.bias, after.direction > before.direction, `arpeggio direction ${ARP_ORDER[after.direction]}`)
        }
        if (colorChanged) {
          const octaves = arpOctaves(preset, after.colorLevel)
          if (octaves !== arpOctaves(preset, before.colorLevel)) {
            push('volume', `${formatUsd(raw.volumePerSec)}/s`, after.color, colorUp, `arpeggiator span ${octaves} octave${octaves === 1 ? '' : 's'}`)
          }
        }
        break
      }
      case 'perc': {
        const activity = `${formatUsd(raw.volumePerSec)}/s · ${formatRate(raw.tradesPerSec)}`
        if (levelChanged) {
          const backbeat = after.level >= preset.drums.clapFromLevel ? 'backbeat on' : 'backbeat off'
          push('trading activity', activity, after.energy, levelUp, `percussion intensity ${tag} · ${backbeat}`)
        }
        if (directionChanged && (after.direction === 1) !== (before.direction === 1)) {
          const buying = after.direction === 1
          push('buy/sell imbalance', formatRatio(raw.imbalance), after.bias, buying, buying ? 'buying pressure adds syncopated kicks' : 'syncopated kicks thin out')
        }
        if (colorChanged && percFillsEnabled(preset, after.colorLevel) !== percFillsEnabled(preset, before.colorLevel)) {
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, colorUp ? 'phrase-end fills on' : 'phrase-end fills off')
        }
        break
      }
      case 'hats': {
        if (levelChanged) {
          const hits = preset.hats.grids[after.level].filter((v) => v > 0).length
          push('trade frequency', `${formatRate(raw.tradesPerSec)} trades`, after.energy, levelUp, `hi-hat pattern ${tag} · up to ${hits} hits per bar`)
        }
        if (directionChanged && (after.direction === -1) !== (before.direction === -1)) {
          const selling = after.direction === -1
          push('buy/sell imbalance', formatRatio(raw.imbalance), after.bias, !selling, selling ? 'accents move to the downbeat' : 'accents move to the off-beat')
        }
        if (colorChanged) {
          const open = openHatsEnabled(after.colorLevel)
          const effect =
            open !== openHatsEnabled(before.colorLevel)
              ? open
                ? 'open hi-hats in'
                : 'open hi-hats out'
              : colorUp
                ? 'accents stronger'
                : 'accents softer'
          push('volume', `${formatUsd(raw.volumePerSec)}/s`, after.color, colorUp, effect)
        }
        break
      }
      case 'atmos':
        break
    }
  }
}
