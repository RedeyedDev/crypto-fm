import { formatBps, formatHz, formatMood, formatRate, formatRatio, formatUsd } from '../lib/format'
import { clamp, clamp01, emaAlpha, lerp } from '../lib/math'
import { ASSETS } from '../market/types'
import type { AssetId, AssetMetrics, MarketMode, MarketSnapshot } from '../market/types'
import {
  arpOctaves,
  describeFills,
  describeProgression,
  filterCutoff,
  leadNoteCount,
  leadSpan,
  playedLevel,
  openHatsEnabled,
  fillInterval,
  progressionFor,
} from './derive'
import { EMOTION_LABELS, emotionIndex } from './mood/emotions'
import type { EmotionId } from './mood/emotions'
import { DEFAULT_MOOD_SETTINGS, MoodEngine } from './mood/engine'
import type { MoodOutput, MoodReport, MoodSettings } from './mood/engine'
import { progressionForMood } from './mood/harmony'
import type { PresetDefinition } from './presets/types'
import { SCALE_LABELS } from './theory'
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
 *
 * With the Mood Engine on, Market Mood and Market Energy join in: mood bends the
 * direction of the lines, the filter and the harmony, energy drives tempo, density
 * and how busy the parts are. Every instrument keeps listening to its own coin.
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
  /** When true the tempo follows Market Energy, or volatility while the Mood Engine is off; otherwise `manualBpm` is used. */
  bpmAuto: boolean
  manualBpm: number
  /** Without it the Mood Engine is off. */
  mood?: MoodSettings
}

export interface MapperOutput {
  params: MusicParams
  /** Null while the Mood Engine is off. */
  mood: MoodReport | null
  events: MappingEvent[]
}

/** Raw imbalance rarely exceeds ±0.5, so it is amplified before use. */
const IMBALANCE_GAIN = 2
const SMOOTHING_MS = 1_500
/** A pattern choice stays for at least this long, so the music and the log never flutter. */
const HOLD_MS = 6_000
const PRESENCE_MS = 2_500

/** Shares of Market Energy (against the coin) in how busy each part is, and in the density. */
const ENERGY_SHARE: Record<InstrumentId, number> = { perc: 0.5, hats: 0.5, arp: 0.5, bass: 0.35, lead: 0.35, atmos: 0 }
const DENSITY_ENERGY_SHARE = 0.6
/** Direction of the melodic parts: what the coin and what the mood contribute. */
const OWN_DIRECTION = 0.5
const MOOD_DIRECTION = 0.7
const MELODIC: readonly InstrumentId[] = ['bass', 'lead', 'arp']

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

/** What the mood adds to a drive. Kept apart, so the log can name the real cause of a change. */
interface MoodShare {
  energy: number
  bias: number
}

/** An event before it gets its number and time. */
export interface EventDraft {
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

/** Why the state changed, in words. */
function causeOfMood(to: EmotionId, brighter: boolean): string {
  if (to === 'neutral') return brighter ? 'selling pressure faded' : 'buying pressure faded'
  if (to === 'despair') return 'heavy selling pressure'
  if (to === 'euphoria') return 'heavy buying pressure'
  if (to === 'melancholy') return brighter ? 'selling pressure eased' : 'sustained selling pressure'
  return brighter ? 'sustained buying pressure' : 'buying pressure eased'
}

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
    mood: null,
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
  private readonly moodEngine = new MoodEngine()
  /** Contributions of coin and mood at the last change of each pattern choice. */
  private readonly causes = new Map<string, { own: number; mood: number }>()
  private readonly booksLost = new Set<AssetId>()
  private energy = 0.5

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
    this.bpm = clampBpm(this.targetBpm(this.settings.mood?.enabled ? this.energy : this.filter), preset.bpmRange)
  }

  setSensitivity(sensitivity: Sensitivity): void {
    this.settings = { ...this.settings, sensitivity }
  }

  setTempo(bpmAuto: boolean, manualBpm: number): void {
    this.settings = { ...this.settings, bpmAuto, manualBpm }
  }

  setMood(mood: MoodSettings): void {
    // Switched on again later, the engine must judge the market afresh.
    if (!mood.enabled) this.moodEngine.reset()
    this.settings = { ...this.settings, mood }
  }

  /** Forgets all smoothing state (used when the data source changes). */
  reset(): void {
    this.initialized = false
    this.moodEngine.reset()
    this.causes.clear()
    this.booksLost.clear()
  }

  /** Numbers and dates an event that did not come from a snapshot, such as the arrival of a new mood in the music. */
  createEvent(draft: EventDraft, time: number, mode: MarketMode): MappingEvent {
    return { ...draft, id: this.nextEventId++, time, mode }
  }

  update(snapshot: MarketSnapshot, dtMs: number): MapperOutput {
    const { preset, sensitivity: s } = this.settings
    const assets = snapshot.assets
    const global = snapshot.global
    const first = !this.initialized
    this.elapsed += dtMs
    const drafts: EventDraft[] = []

    // --- 1. Targets -------------------------------------------------------
    const moodSettings = this.settings.mood ?? { ...DEFAULT_MOOD_SETTINGS, enabled: false }
    const feeling = moodSettings.enabled
      ? this.moodEngine.update(snapshot.sentiment, moodSettings, dtMs, snapshot.mode === 'simulation')
      : null
    const mood = feeling?.params ?? null
    if (mood) this.energy = mood.energy
    const volumeDensity = scaleUnsigned(global.norm.volume, s.density)
    const volatility = scaleUnsigned(global.norm.volatility, s.filterTempo)
    const density = mood ? lerp(volumeDensity, mood.energy, DENSITY_ENERGY_SHARE) : volumeDensity
    const filter = mood
      ? clamp01(0.5 + 0.38 * mood.mood * preset.mood.expression + 0.3 * (volatility - 0.5))
      : volatility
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
      atmos: { energy: density, bias: imbalance, color: mood ? volatility : filter },
    }
    const shares = {} as Record<InstrumentId, MoodShare>
    for (const id of INSTRUMENTS) {
      shares[id] = { energy: 0, bias: 0 }
      if (!mood) continue
      const target = targets[id]
      const share = ENERGY_SHARE[id]
      shares[id].energy = share * mood.energy
      target.energy = (1 - share) * target.energy
      if (MELODIC.includes(id)) {
        shares[id].bias = MOOD_DIRECTION * mood.mood
        target.bias *= OWN_DIRECTION
      }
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
      const own = targets[id]
      const target = { ...own, energy: own.energy + shares[id].energy, bias: clamp(own.bias + shares[id].bias, -1, 1) }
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
          this.describeInstrument(id, assets[source], previous, drives[id], own, shares[id], feeling, drafts)
        }
      }
      if (first) this.rememberCauses(id, own, shares[id])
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

    const bpmTarget = this.targetBpm(mood?.energy ?? this.filter)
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
        // Under the Mood Engine the tempo has its own cause, energy, and its own entry.
        const tempo = this.settings.bpmAuto && !mood ? ` · tempo → ${bpmTarget.toFixed(1)} BPM` : ''
        drafts.push({
          source: 'MARKET',
          metric: mood ? 'mood and volatility' : 'volatility',
          value: mood && feeling ? formatMood(feeling.report.mood) : formatBps(global.raw.volatilityBps, false),
          norm: this.filter,
          direction: filterLevel > this.filterLevel ? 'up' : 'down',
          target: mood ? 'Filter' : 'Filter and tempo',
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
          effect: mood
            ? `tension ${tensionLevel + 1}/${TENSION_LEVELS} · ${tensionLevel > this.tensionLevel ? 'richer' : 'plainer'} chords`
            : `tension ${tensionLevel + 1}/${TENSION_LEVELS} · chords ${describeProgression(progressionFor(preset, tensionLevel))}`,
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
    if (feeling && !first) this.describeMood(feeling, bpmTarget, drafts)
    if (feeling) this.describeBooks(snapshot, drafts)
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
      mood,
    }
    const events = drafts.map((draft) => this.createEvent(draft, snapshot.time, snapshot.mode))
    return { params, mood: feeling?.report ?? null, events }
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

  /** `intensity` is Market Energy, or the volatility while the Mood Engine is off. */
  private targetBpm(intensity: number): number {
    const { preset, bpmAuto, manualBpm } = this.settings
    const target = bpmAuto ? lerp(preset.bpmRange[0], preset.bpmRange[1], intensity) : manualBpm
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

  /** Entries for the mood itself: a new state, more or less energy, bursts and the harmony that follows. */
  private describeMood({ params, report, change }: MoodOutput, bpmTarget: number, out: EventDraft[]): void {
    const { preset, bpmAuto, mood } = this.settings
    const manual = report.status === 'override'
    const push = (metric: string, value: string, up: boolean, target: string, effect: string, timing: EventDraft['timing']) =>
      out.push({ source: 'MARKET', metric, value, norm: params.mood, direction: up ? 'up' : 'down', target, effect, timing })

    if (change.emotion) {
      const { from, to } = change.emotion
      const up = emotionIndex(to) > emotionIndex(from)
      const mode = mood?.followMode === false ? 'scale kept' : SCALE_LABELS[preset.mood.modes[to]]
      const chords = describeProgression(progressionForMood(preset.mood, to, params.development, params.vibe))
      push(
        manual ? 'mood set by hand' : causeOfMood(to, up),
        formatMood(report.mood),
        up,
        'Mood',
        `${EMOTION_LABELS[to]} · ${mode} · chords ${chords}`,
        'next phrase',
      )
    } else if (change.development) {
      const deeper = change.development.to > change.development.from
      const chords = describeProgression(progressionForMood(preset.mood, params.emotion, params.development, params.vibe))
      push('15-minute trend', formatMood(report.mood), deeper, 'Harmony', `${deeper ? 'develops' : 'settles'} · chords ${chords}`, 'next phrase')
    }
    if (change.energyLevel) {
      const { from, to } = change.energyLevel
      const up = to > from
      const tempo = bpmAuto ? ` · tempo → ${bpmTarget.toFixed(1)} BPM` : ''
      push(manual ? 'energy set by hand' : 'energy', String(Math.round(report.energy)), up, 'Rhythm', `${up ? 'more' : 'less'} intensity ${to + 1}/${LEVELS}${tempo}`, 'now')
    }
    if (change.surge && change.surge.to !== 0) {
      const buying = change.surge.to === 1
      push(`burst of ${buying ? 'buying' : 'selling'}`, 'last 30 s', buying, 'Accents', 'a fill and a richer chord', 'next phrase')
    }
  }

  /** Reports coins whose order book drops out of the calculation or returns to it. */
  private describeBooks({ sentiment }: MarketSnapshot, out: EventDraft[]): void {
    // A book that is synchronizing is neither: that usually takes a second.
    const gone = ASSETS.filter((id) => ['unavailable', 'stale'].includes(sentiment.assets[id].book) && !this.booksLost.has(id))
    const back = ASSETS.filter((id) => sentiment.assets[id].book === 'live' && this.booksLost.has(id))
    const push = (assets: AssetId[], value: string, direction: 'up' | 'down', effect: string) => {
      if (assets.length === 0) return
      const metric = `order book ${assets.join(', ')}`
      out.push({ source: 'MARKET', metric, value, norm: direction === 'up' ? 1 : 0, direction, target: 'Mood', effect, timing: 'now' })
    }
    push(gone, 'unavailable', 'down', 'falls back to trades and momentum')
    push(back, 'available again', 'up', 'order books support the trades again')
    for (const id of gone) this.booksLost.add(id)
    for (const id of back) this.booksLost.delete(id)
  }

  private rememberCauses(id: InstrumentId, own: DriveTarget, share: MoodShare): void {
    this.causes.set(`${id}.energy`, { own: own.energy, mood: share.energy })
    this.causes.set(`${id}.bias`, { own: own.bias, mood: share.bias })
  }

  /** Adds an event for every audible change of one asset-driven instrument. */
  private describeInstrument(
    id: InstrumentId,
    metrics: AssetMetrics,
    before: InstrumentDrive,
    after: InstrumentDrive,
    own: DriveTarget,
    share: MoodShare,
    feeling: MoodOutput | null,
    out: EventDraft[],
  ): void {
    const { preset } = this.settings
    const mood = feeling?.params ?? null
    const source: AssetId = metrics.asset
    const raw = metrics.raw
    const target = INSTRUMENT_LABELS[id]
    const push = (metric: string, value: string, norm: number, rising: boolean, effect: string) =>
      out.push({ source, metric, value, norm, direction: rising ? 'up' : 'down', target, effect, timing: 'next phrase' })
    /** Names the mood instead of the coin when it contributed more to this change. */
    const pushBlend = (key: 'energy' | 'bias', metric: string, value: string, norm: number, rising: boolean, effect: string) => {
      const last = this.causes.get(`${id}.${key}`)
      const now = { own: own[key], mood: share[key] }
      this.causes.set(`${id}.${key}`, now)
      const sign = rising ? 1 : -1
      if (!feeling || !last || (now.mood - last.mood) * sign <= (now.own - last.own) * sign) {
        push(metric, value, norm, rising, effect)
        return
      }
      const { report } = feeling
      out.push({
        source: 'MARKET',
        metric: key === 'energy' ? 'energy' : 'mood',
        value: key === 'energy' ? String(Math.round(report.energy)) : formatMood(report.mood),
        norm,
        direction: rising ? 'up' : 'down',
        target,
        effect,
        timing: 'next phrase',
      })
    }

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
          const notes = preset.bass.rhythms[playedLevel(id, after.level, mood)].length
          pushBlend('energy', 'momentum', momentum, after.bias, levelUp, `bassline variation ${tag} · up to ${notes} notes per bar`)
        }
        if (directionChanged) {
          pushBlend('bias', 'momentum', momentum, after.bias, after.direction > before.direction, `bassline contour ${CONTOUR[after.direction]}`)
        }
        if (colorChanged && (after.colorLevel === 2) !== (before.colorLevel === 2)) {
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, colorUp ? 'bass adds octave jumps' : 'bass drops octave jumps')
        }
        break
      }
      case 'lead': {
        const change = formatBps(raw.priceChangeBps)
        if (levelChanged) {
          pushBlend('energy', 'price change', change, after.bias, levelUp, `melody ${leadNoteCount(preset, after.level, mood)} notes per motif`)
        }
        if (directionChanged) {
          pushBlend('bias', 'price change', change, after.bias, after.direction > before.direction, `melody contour ${CONTOUR[after.direction]}`)
        }
        if (colorChanged) {
          const span = leadSpan(preset, after.colorLevel, mood)
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, `melody range ${colorUp ? 'expanded' : 'narrowed'} to ${span} scale steps`)
        }
        break
      }
      case 'arp': {
        if (levelChanged) {
          const notes = preset.arp.gates[playedLevel(id, after.level, mood)].filter((g) => g > 0).length
          pushBlend('energy', 'volatility', formatBps(raw.volatilityBps, false), after.energy, levelUp, `arpeggiator rate ${tag} · up to ${notes} notes per bar`)
        }
        if (directionChanged) {
          pushBlend('bias', 'price change', formatBps(raw.priceChangeBps), after.bias, after.direction > before.direction, `arpeggio direction ${ARP_ORDER[after.direction]}`)
        }
        if (colorChanged) {
          const octaves = arpOctaves(preset, after.colorLevel, mood)
          if (octaves !== arpOctaves(preset, before.colorLevel, mood)) {
            push('volume', `${formatUsd(raw.volumePerSec)}/s`, after.color, colorUp, `arpeggiator span ${octaves} octave${octaves === 1 ? '' : 's'}`)
          }
        }
        break
      }
      case 'perc': {
        const activity = `${formatUsd(raw.volumePerSec)}/s · ${formatRate(raw.tradesPerSec)}`
        if (levelChanged) {
          const backbeat = after.level >= preset.drums.clapFromLevel ? 'backbeat on' : 'backbeat off'
          pushBlend('energy', 'trading activity', activity, after.energy, levelUp, `percussion intensity ${tag} · ${backbeat}`)
        }
        if (directionChanged && (after.direction === 1) !== (before.direction === 1)) {
          const buying = after.direction === 1
          push('buy/sell imbalance', formatRatio(raw.imbalance), after.bias, buying, buying ? 'buying pressure adds syncopated kicks' : 'syncopated kicks thin out')
        }
        const fills = fillInterval(preset, after.colorLevel, mood)
        if (colorChanged && fills !== fillInterval(preset, before.colorLevel, mood)) {
          const effect = mood && fills !== null ? describeFills(fills) : colorUp ? 'phrase-end fills on' : 'phrase-end fills off'
          push('volatility', formatBps(raw.volatilityBps, false), after.color, colorUp, effect)
        }
        break
      }
      case 'hats': {
        if (levelChanged) {
          const hits = preset.hats.grids[after.level].filter((v) => v > 0).length
          pushBlend('energy', 'trade frequency', `${formatRate(raw.tradesPerSec)} trades`, after.energy, levelUp, `hi-hat pattern ${tag} · up to ${hits} hits per bar`)
        }
        if (directionChanged && (after.direction === -1) !== (before.direction === -1)) {
          const selling = after.direction === -1
          push('buy/sell imbalance', formatRatio(raw.imbalance), after.bias, !selling, selling ? 'accents move to the downbeat' : 'accents move to the off-beat')
        }
        if (colorChanged) {
          const open = openHatsEnabled(after.colorLevel, mood)
          const effect =
            open !== openHatsEnabled(before.colorLevel, mood)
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
