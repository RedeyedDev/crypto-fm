import { clamp, clamp01, emaAlpha } from '../../lib/math'
import type { MarketSentiment } from '../../market/sentiment/types'
import type { MoodParams } from '../types'
import { LEVELS } from '../types'
import { classifyMood, emotionIndex, nextEmotion } from './emotions'
import type { EmotionId } from './emotions'
import { DEFAULT_VIBE } from './vibes'
import type { VibeId } from './vibes'

export interface MoodSettings {
  enabled: boolean
  /** Multipliers around neutral: 0 ignores the market, 1 is the measured value. */
  moodSensitivity: number
  energySensitivity: number
  /** Whether the scale follows the mood, or stays as chosen by hand. */
  followMode: boolean
  /** How catchy or strange the music is. The market has no say in it. */
  vibe: VibeId
  /** Mood (-100..100) and Energy (0..100) set by hand. Only ever used with simulated data. */
  override: { mood: number; energy: number } | null
}

export const DEFAULT_MOOD_SETTINGS: MoodSettings = {
  enabled: true,
  moodSensitivity: 1,
  energySensitivity: 1,
  followMode: true,
  vibe: DEFAULT_VIBE,
  override: null,
}

export interface MoodEngineConfig {
  /** Points by which a boundary must be passed before the state may change. */
  hysteresis: number
  /** Extra points when the slow window still points the other way. */
  counterTrendHysteresis: number
  /** How long the market has to stay beyond the boundary: at the margin, and far beyond it. */
  confirmMs: number
  strongConfirmMs: number
  /** Points beyond the boundary that count as far. */
  strongOvershoot: number
  /** Shortest time between two changes of state. */
  minStateMs: number
  /** Smoothing of the continuous mood and energy. */
  smoothingMs: number
  /** Distance between the fast and the medium window that counts as a burst, and where it ends. */
  surgeOn: number
  surgeOff: number
  /** Support by the slow window from which the harmony develops. */
  developmentAt: readonly [number, number]
  /** Shortest time between two changes of the energy level, a surge or the development. */
  holdMs: number
}

export const DEFAULT_MOOD_CONFIG: MoodEngineConfig = {
  hysteresis: 5,
  counterTrendHysteresis: 5,
  confirmMs: 6_000,
  strongConfirmMs: 2_000,
  strongOvershoot: 25,
  minStateMs: 45_000,
  smoothingMs: 1_500,
  surgeOn: 40,
  surgeOff: 20,
  developmentAt: [15, 45],
  holdMs: 8_000,
}

/**
 * live     – following the market
 * warming  – not enough data yet; the mood fades in and the state waits
 * stale    – no fresh trades; the state is held
 * override – set by hand in Simulation
 */
export type MoodStatus = 'live' | 'warming' | 'stale' | 'override'

export interface MoodReport {
  status: MoodStatus
  /** The numbers the music follows, after sensitivity: -100..100 and 0..100. */
  mood: number
  energy: number
  emotion: EmotionId
  /** The state the market points to but has not confirmed yet. */
  candidate: EmotionId | null
  /** Why the candidate has to wait, and for how long at least. */
  waitingMs: number
  /** Time since the last change of state. */
  sinceChangeMs: number
}

export interface MoodChange {
  emotion?: { from: EmotionId; to: EmotionId }
  energyLevel?: { from: number; to: number }
  surge?: { from: -1 | 0 | 1; to: -1 | 0 | 1 }
  development?: { from: number; to: number }
}

export interface MoodOutput {
  params: MoodParams
  report: MoodReport
  change: MoodChange
}

/**
 * Turns the continuous market sentiment into a stable emotional state.
 *
 * The medium window decides about the state. The slow one makes changes against the
 * longer trend harder and lets the harmony develop when it agrees. The fast one only
 * reports bursts. Time comes in through `update`, so equal input gives equal output.
 */
export class MoodEngine {
  private readonly config: MoodEngineConfig
  private emotion: EmotionId = 'neutral'
  private mood: number | null = null
  private energy: number | null = null
  private energyLevel = 2
  private surge: -1 | 0 | 1 = 0
  private development: 0 | 1 | 2 = 0
  private elapsed = 0
  private emotionSince = -Infinity
  private pendingSide: -1 | 0 | 1 = 0
  private pendingMs = 0
  private readonly changedAt = { energyLevel: -Infinity, surge: -Infinity, development: -Infinity }

  constructor(config: MoodEngineConfig = DEFAULT_MOOD_CONFIG) {
    this.config = config
  }

  /** Forgets everything: another market must not inherit the mood of this one. */
  reset(): void {
    this.emotion = 'neutral'
    this.mood = null
    this.energy = null
    this.energyLevel = 2
    this.surge = 0
    this.development = 0
    this.emotionSince = -Infinity
    this.pendingSide = 0
    this.pendingMs = 0
    this.changedAt.energyLevel = this.changedAt.surge = this.changedAt.development = -Infinity
  }

  update(sentiment: MarketSentiment, settings: MoodSettings, dtMs: number, simulated: boolean): MoodOutput {
    const { config } = this
    this.elapsed += dtMs
    // A hand-set mood must never pass for a live one, whatever the caller does.
    const override = simulated ? settings.override : null
    const { fast, medium, slow } = sentiment.windows
    const status: MoodStatus = override
      ? 'override'
      : sentiment.coverage === 0
        ? 'stale'
        : medium.confidence < 0.999
          ? 'warming'
          : 'live'

    const scaleMood = (value: number) => clamp(value * settings.moodSensitivity, -100, 100)
    const scaleEnergy = (value: number) => clamp(50 + (value - 50) * settings.energySensitivity, 0, 100)
    const change: MoodChange = {}

    if (status !== 'stale') {
      const mood = scaleMood(override?.mood ?? sentiment.mood)
      const energy = scaleEnergy(override?.energy ?? sentiment.energy)
      const alpha = emaAlpha(dtMs, config.smoothingMs)
      this.mood = this.mood === null ? mood : this.mood + (mood - this.mood) * alpha
      this.energy = this.energy === null ? energy : this.energy + (energy - this.energy) * alpha

      const trend = scaleMood(override?.mood ?? slow.mood)
      const burst = override ? 0 : scaleMood(fast.mood) - mood
      if (status !== 'warming') this.updateEmotion(mood, trend, override !== null, dtMs, change)
      this.updateLevels(energy, burst, trend, change)
    }

    const candidate = this.pendingSide === 0 ? null : this.candidate(this.mood ?? 0)
    return {
      params: {
        emotion: this.emotion,
        mood: (this.mood ?? 0) / 100,
        energy: (this.energy ?? 50) / 100,
        energyLevel: this.energyLevel,
        surge: this.surge,
        development: this.development,
        followMode: settings.followMode,
        vibe: settings.vibe,
      },
      report: {
        status,
        mood: this.mood ?? 0,
        energy: this.energy ?? 50,
        emotion: this.emotion,
        candidate: candidate === this.emotion ? null : candidate,
        waitingMs: Math.max(0, config.minStateMs - (this.elapsed - this.emotionSince), config.strongConfirmMs - this.pendingMs),
        sinceChangeMs: this.elapsed - this.emotionSince,
      },
      change,
    }
  }

  private candidate(mood: number): EmotionId {
    const plain = classifyMood(mood)
    return Math.sign(emotionIndex(plain) - emotionIndex(this.emotion)) === this.pendingSide ? plain : this.emotion
  }

  private updateEmotion(mood: number, trend: number, immediate: boolean, dtMs: number, change: MoodChange): void {
    const { hysteresis, counterTrendHysteresis, confirmMs, strongConfirmMs, strongOvershoot, minStateMs } = this.config
    const target = nextEmotion(mood, this.emotion, {
      darker: hysteresis + (trend > 20 ? counterTrendHysteresis : 0),
      brighter: hysteresis + (trend < -20 ? counterTrendHysteresis : 0),
    })
    const side = Math.sign(emotionIndex(target) - emotionIndex(this.emotion)) as -1 | 0 | 1
    // The clock keeps running while the market moves on in the same direction.
    this.pendingMs = side !== 0 && side === this.pendingSide ? this.pendingMs + dtMs : 0
    this.pendingSide = side
    if (side === 0) return

    // Each state spans 40 points; more than that means that the move is already unmistakable.
    const jump = Math.abs(emotionIndex(target) - emotionIndex(this.emotion)) > 1
    const beyond = Math.abs(mood - this.exitBoundary(side)) - hysteresis
    const strength = jump ? 1 : clamp01(beyond / strongOvershoot)
    const needed = confirmMs + (strongConfirmMs - confirmMs) * strength
    const settled = this.elapsed - this.emotionSince >= minStateMs
    if (!immediate && (this.pendingMs < needed || !settled)) return

    change.emotion = { from: this.emotion, to: target }
    this.emotion = target
    this.emotionSince = this.elapsed
    this.pendingSide = 0
    this.pendingMs = 0
  }

  /** The boundary between the current state and its neighbour on the given side. */
  private exitBoundary(side: -1 | 1): number {
    const boundaries = [-60, -20, 20, 60]
    const index = emotionIndex(this.emotion)
    return side === 1 ? boundaries[index] : boundaries[index - 1]
  }

  private updateLevels(energy: number, burst: number, trend: number, change: MoodChange): void {
    const { surgeOn, surgeOff, developmentAt } = this.config

    const level = quantize(energy / 100, this.energyLevel, LEVELS)
    if (level !== this.energyLevel && this.free('energyLevel')) {
      change.energyLevel = { from: this.energyLevel, to: level }
      this.energyLevel = level
    }

    const limit = (side: -1 | 1) => (this.surge === side ? surgeOff : surgeOn)
    const surge = burst > limit(1) ? 1 : burst < -limit(-1) ? -1 : 0
    if (surge !== this.surge && this.free('surge')) {
      change.surge = { from: this.surge, to: surge }
      this.surge = surge
    }

    // Neutral develops when the slow window leans anywhere, the others when it agrees with them.
    const side = Math.sign(emotionIndex(this.emotion) - emotionIndex('neutral'))
    const support = side === 0 ? Math.abs(trend) : trend * side
    const at = (i: 0 | 1) => developmentAt[i] - (this.development > i ? 5 : 0)
    const development = support > at(1) ? 2 : support > at(0) ? 1 : 0
    if (development !== this.development && this.free('development')) {
      change.development = { from: this.development, to: development }
      this.development = development
    }
  }

  private free(key: keyof typeof this.changedAt): boolean {
    if (this.elapsed - this.changedAt[key] < this.config.holdMs) return false
    this.changedAt[key] = this.elapsed
    return true
  }
}

/** 0..1 into `levels` steps; a boundary must be passed by 4% to switch. */
function quantize(value: number, previous: number, levels: number): number {
  const scaled = clamp01(value) * levels
  const margin = 0.04 * levels
  let level = previous
  while (level < levels - 1 && scaled > level + 1 + margin) level++
  while (level > 0 && scaled < level - margin) level--
  return level
}
