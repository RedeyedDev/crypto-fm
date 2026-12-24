import { degreeToMidi, scaleLength, scaleTones, tonicNear } from '../theory'
import type { ScaleId, Tonality } from '../theory'
import type { MoodParams } from '../types'
import { BARS_PER_PHRASE } from '../types'
import { EMOTIONS, emotionIndex } from './emotions'
import type { EmotionId } from './emotions'
import { EXPRESSION } from './profiles'
import type { MoodProfile } from './profiles'
import { VIBES } from './vibes'
import type { VibeId } from './vibes'

/**
 * Harmony under the Mood Engine. All modes of a station share its tonic. When the
 * mood changes, one phrase leads from the old mode to the new one through pivot
 * chords, which consist of notes both modes have. The new state then begins with the
 * next phrase, on the tonic.
 */

export interface HarmonyBar {
  tonality: Tonality
  /** Scale degree of the chord root. */
  degree: number
  /** Pitches of the chord, led smoothly from the previous one. */
  voicing: readonly number[]
}

export interface PhraseHarmony {
  /** The state this phrase ends in. */
  emotion: EmotionId
  /** The state it started from, only while the phrase leads from one to another. */
  from: EmotionId | null
  /** The vibe the phrase is written in. */
  vibe: VibeId
  bars: readonly HarmonyBar[]
}

export interface HarmonyRequest {
  profile: MoodProfile
  /** The key of the station, with the scale selected by hand. */
  tonality: Tonality
  mood: MoodParams
  tensionLevel: number
  /** Colours that the genre has in every chord. */
  richness?: number
  /** Pitch the chords are centred on. */
  register: number
}

/** At most this many neighbouring states are crossed per phrase. */
const HOPS_PER_PHRASE = 2
/** Preferred chords for leaving a mode: subtonic, dominant, subdominant, then the rest. */
const PIVOT_PREFERENCE = [6, 4, 3, 5, 1, 2, 0]

/** The key and mode for a state. A scale chosen by hand overrides the profile. */
export function tonalityFor(profile: MoodProfile, tonality: Tonality, emotion: EmotionId, followMode: boolean): Tonality {
  return followMode ? { root: tonality.root, scale: profile.modes[emotion] } : tonality
}

/** Chord roots whose triad has the same notes in both modes, best first. */
export function pivotDegrees(from: ScaleId, to: ScaleId): number[] {
  const a = scaleTones(from)
  const b = scaleTones(to)
  if (a.length !== b.length) return []
  return PIVOT_PREFERENCE.filter((degree) =>
    [0, 2, 4].every((step) => a[(degree + step) % a.length] === b[(degree + step) % b.length]),
  )
}

/** The chord loop of a state: written by the genre, or by the vibe for the mode of that state. */
export function progressionForMood(profile: MoodProfile, emotion: EmotionId, development: number, vibe: VibeId): readonly number[] {
  const options = VIBES[vibe].loops?.[profile.modes[emotion]] ?? profile.progressions[emotion]
  return options[Math.min(Math.max(0, development), options.length - 1)]
}

/** Plans the chords of the next phrase, continuing from the previous one if there is one. */
export function planHarmony(request: HarmonyRequest, previous: PhraseHarmony | null): PhraseHarmony {
  const { profile, tonality, mood } = request
  const { vibe } = mood
  const key = (emotion: EmotionId) => tonalityFor(profile, tonality, emotion, mood.followMode)
  const lead = (bars: { tonality: Tonality; degree: number }[], emotion: EmotionId): HarmonyBar[] => {
    let voicing = previous?.bars[previous.bars.length - 1].voicing ?? null
    return bars.map((bar, i) => {
      // A chord that stays is held, not voiced again.
      const stays = i > 0 && bar.degree === bars[i - 1].degree && bar.tonality.scale === bars[i - 1].tonality.scale
      if (stays && voicing) return { ...bar, voicing }
      const steps = fittingSteps(bar.tonality, bar.degree, VIBES[vibe].voicing ?? EXPRESSION[emotion].voicing)
      voicing = voiceChord(bar.tonality, bar.degree, steps.slice(0, chordSize(mood, request.tensionLevel) + (request.richness ?? 0)), request.register, voicing)
      return { ...bar, voicing }
    })
  }

  if (!previous || previous.emotion === mood.emotion) {
    const progression = progressionForMood(profile, mood.emotion, mood.development, vibe)
    const bars = Array.from({ length: BARS_PER_PHRASE }, (_, bar) => ({
      tonality: key(mood.emotion),
      degree: progression[bar % progression.length],
    }))
    return { emotion: mood.emotion, from: null, vibe, bars: lead(bars, mood.emotion) }
  }

  const from = previous.emotion
  const route = statesBetween(from, mood.emotion).slice(0, HOPS_PER_PHRASE)
  const arrival = route[route.length - 1]
  const old = key(from)
  const pivots = (a: Tonality, b: Tonality) => {
    const degrees = pivotDegrees(a.scale, b.scale)
    return degrees.length > 0 ? degrees : [0]
  }
  const bars: { tonality: Tonality; degree: number }[] = []
  if (route.length === 1) {
    const [first, second = first] = pivots(old, key(arrival))
    const home = progressionForMood(profile, from, 0, vibe)
    bars.push({ tonality: old, degree: home[0] }, { tonality: old, degree: home[1] })
    // The stronger pull to the tonic comes last.
    bars.push({ tonality: key(arrival), degree: second }, { tonality: key(arrival), degree: first })
  } else {
    const middle = key(route[0])
    const [enter] = pivots(old, middle)
    const [leave, approach = leave] = pivots(middle, key(arrival))
    bars.push({ tonality: old, degree: 0 }, { tonality: middle, degree: enter })
    bars.push({ tonality: key(arrival), degree: approach }, { tonality: key(arrival), degree: leave })
  }
  return { emotion: arrival, from, vibe, bars: lead(bars, arrival) }
}

/** The states passed on the way, without the first and including the last. */
function statesBetween(from: EmotionId, to: EmotionId): EmotionId[] {
  const start = emotionIndex(from)
  const end = emotionIndex(to)
  const direction = Math.sign(end - start)
  return Array.from({ length: Math.abs(end - start) }, (_, i) => EMOTIONS[start + direction * (i + 1)])
}

/** Three notes in a calm market; tension, sudden bursts and the vibe add the richer ones. */
const chordSize = (mood: MoodParams, tensionLevel: number): number =>
  Math.max(3, 3 + (tensionLevel >= 1 ? 1 : 0) + (tensionLevel >= 2 || mood.surge !== 0 ? 1 : 0) + VIBES[mood.vibe].richness)

/** Semitones above the root that enrich any chord: second, fourth, fifth, sixth, minor seventh. */
const COLOURS = [2, 5, 7, 9, 10]
const MAJOR_THIRD = 4
const MAJOR_SEVENTH = 11

/**
 * The steps that sound good on this chord. Root, third and fifth always do. The same
 * seventh or ninth is lush on one degree of a mode and sour on the next, so the sour
 * ones are left out: flat ninths, and major sevenths over a minor third.
 */
export function fittingSteps(tonality: Tonality, degree: number, steps: readonly number[]): number[] {
  const length = scaleLength(tonality)
  const above = (step: number) => (((degreeToMidi(tonality, degree + step, 0) - degreeToMidi(tonality, degree, 0)) % 12) + 12) % 12
  return steps.filter((step) => {
    if ([0, 2, 4].includes(step % length)) return true
    const interval = above(step)
    return COLOURS.includes(interval) || (interval === MAJOR_SEVENTH && above(2) === MAJOR_THIRD)
  })
}

/**
 * Places a chord. The first one is spread as its voicing describes; every following
 * chord moves each voice as little as possible, so common notes simply stay.
 */
export function voiceChord(
  tonality: Tonality,
  degree: number,
  steps: readonly number[],
  register: number,
  previous: readonly number[] | null,
): number[] {
  const length = scaleLength(tonality)
  const tonic = tonicNear(tonality, register)
  const root = degree > 3 ? degree - length : degree
  const open = steps.map((step) => degreeToMidi(tonality, root + step, tonic))
  if (!previous || previous.length === 0) return [...open].sort((a, b) => a - b)

  const low = register - 8
  const high = register + 21
  const classes = [...new Set(open.map((midi) => ((midi % 12) + 12) % 12))]
  let best: number[] = open
  let bestCost = Infinity
  const place = (index: number, chosen: number[]) => {
    if (index === classes.length) {
      const chord = [...chosen].sort((a, b) => a - b)
      const cost = movement(previous, chord)
      if (cost < bestCost) {
        bestCost = cost
        best = chord
      }
      return
    }
    for (let midi = low + ((((classes[index] - low) % 12) + 12) % 12); midi <= high; midi += 12) place(index + 1, [...chosen, midi])
  }
  place(0, [])
  return [...best].sort((a, b) => a - b)
}

/** Total distance the voices travel, plus a price for muddy or clashing spacing. */
function movement(from: readonly number[], to: readonly number[]): number {
  const nearest = (midi: number, others: readonly number[]) => Math.min(...others.map((other) => Math.abs(other - midi)))
  // One voice that leaps is heard more than several that step.
  const travel = (distance: number) => distance + 3 * Math.max(0, distance - 4)
  let cost = 0
  for (const midi of to) cost += travel(nearest(midi, from))
  for (const midi of from) cost += travel(nearest(midi, to))
  for (let i = 1; i < to.length; i++) {
    const gap = to[i] - to[i - 1]
    if (gap < 2) cost += 8
    if (gap < 5 && to[i - 1] < 50) cost += 6
    if (gap > 12) cost += gap - 12
  }
  return cost
}
