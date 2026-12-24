import { clamp01 } from '../lib/math'
import { createRng, hashSeed } from '../lib/rng'
import type { Rng } from '../lib/rng'
import { EXPRESSION } from './mood/profiles'
import type { EmotionExpression } from './mood/profiles'
import { fittingSteps, planHarmony } from './mood/harmony'
import type { PhraseHarmony } from './mood/harmony'
import { VIBES } from './mood/vibes'
import type { BassRole, Vibe } from './mood/vibes'
import { arpOctaves, expressed, fillInterval, leadNoteCount, leadSpan, openHatsEnabled, playedLevel, progressionFor } from './derive'
import type { PresetDefinition, StepGrid } from './presets/types'
import { clampVelocity } from './safety'
import { chordDegrees, degreeToMidi, isInScale, rubsAgainstChord, scaleLength, snapToChord, tonicNear } from './theory'
import type { Tonality } from './theory'
import { BARS_PER_PHRASE, DRUM_MIDI, INSTRUMENTS, PHRASES_PER_SECTION, STEPS_PER_BAR } from './types'
import type { BarPattern, DrumSound, InstrumentId, MoodParams, MusicParams, NoteEvent } from './types'

/**
 * The composer: a pure function from (market parameters, preset, key, seed, bar)
 * to notes.
 *
 * Music is organized in 4-bar phrases. At each phrase boundary the market's
 * current state selects pattern variants and writes short motifs (`createPhrase`);
 * every bar is then rendered from that phrase (`composeBar`). Motifs repeat
 * inside a phrase, which is what makes the result sound composed rather than
 * random, while density and velocities keep reacting from bar to bar.
 *
 * Randomness comes only from seeded streams keyed by (seed, phrase, instrument).
 * Each optional hit carries a fixed threshold; it plays when the relevant market
 * intensity exceeds it, so a rising market adds notes in a stable order instead
 * of reshuffling the pattern.
 *
 * With the Mood Engine on, each phrase also gets a harmonic plan (`mood/harmony.ts`)
 * and the expression of its emotional state (`mood/profiles.ts`). The groove then holds
 * for a section of four phrases, and the melody is a one-bar hook (`createHook`) in the
 * form A A B A. The vibe (`mood/vibes.ts`) bends chords, melody and bass away from that.
 * Drums and sounds always come from the preset.
 */

export interface ComposeContext {
  params: MusicParams
  preset: PresetDefinition
  tonality: Tonality
  seed: number
  /** Counts how often the listener asked for another melody. */
  hook?: number
}

interface BassPhrase {
  steps: readonly number[]
  /** Scale-degree offset above the chord root, per hit. */
  offsets: number[]
  thresholds: number[]
  velocities: number[]
  /** Approach note played as the last hit of the phrase: a step below or above. */
  turnaround: number
}

interface LeadNote {
  /** Position in the two-bar motif, 0..31. */
  step: number
  /** Scale degree relative to the tonic at the lead register. */
  degree: number
  length: number
  velocity: number
}

interface PercHit {
  step: number
  sound: DrumSound
  velocity: number
  threshold: number
}

export interface PhraseState {
  index: number
  /** The bar of the phrase it was written in: above 0 when the listener changed the music on the way. */
  start: number
  /** Chord root degree for each bar of the phrase. */
  progression: readonly number[]
  tensionLevel: number
  bass: BassPhrase
  lead: { notes: LeadNote[]; answerShift: number }
  arp: {
    gates: readonly number[]
    thresholds: number[]
    order: -1 | 0 | 1
    octaves: number
    /** Chord notes as scale steps above the root. */
    chord: readonly number[]
  }
  perc: {
    clap: boolean
    ghostThresholds: number[]
    /** Null in genres without quiet snares between the backbeats. */
    snareThresholds: number[] | null
    hits: PercHit[]
    fills: boolean
    pushed: boolean
  }
  hats: {
    grid: readonly number[]
    thresholds: number[]
    open: boolean
    accentOffbeat: boolean
    accent: number
    rolls: boolean
  }
  atmos: { level: number; size: number }
  /** Null while the Mood Engine is off. */
  harmony: PhraseHarmony | null
}

/** Metric weight of each sixteenth: downbeats strongest, odd sixteenths weakest. */
const STEP_WEIGHT = [1, 0.2, 0.6, 0.3, 0.9, 0.2, 0.6, 0.3, 0.95, 0.2, 0.6, 0.3, 0.9, 0.2, 0.6, 0.35]

/** Instrument index used to derive independent random streams. */
const STREAM: Record<InstrumentId, number> = { perc: 1, hats: 2, bass: 3, lead: 4, arp: 5, atmos: 6 }

/** How much of the optional material plays for a given rhythmic density. */
const densityGate = (density: number): number => 0.35 + 0.65 * clamp01(density)

/** Evenly distributed pulses (Euclidean rhythm), rotated by `rotation` steps. */
export function euclid(pulses: number, steps: number, rotation = 0): boolean[] {
  const count = Math.max(0, Math.min(steps, Math.round(pulses)))
  return Array.from({ length: steps }, (_, i) => {
    const j = (((i - rotation) % steps) + steps) % steps
    return (j * count) % steps < count
  })
}

// ---------------------------------------------------------------------------
// Phrase level
// ---------------------------------------------------------------------------

/** The mood as far as the composer is concerned: null leaves the preset exactly as written. */
interface Feeling {
  params: MoodParams
  expression: EmotionExpression
  /** How far the genre goes along, 0..1. */
  strength: number
  vibe: Vibe
}

function feelingOf(ctx: ComposeContext, harmony: PhraseHarmony | null): Feeling | null {
  const { mood } = ctx.params
  if (!mood || !harmony) return null
  // A phrase that leads elsewhere still speaks with the voice it started in.
  const emotion = harmony.from ?? harmony.emotion
  const params = { ...mood, emotion, vibe: harmony.vibe }
  return { params, expression: EXPRESSION[emotion], strength: ctx.preset.mood.expression, vibe: VIBES[harmony.vibe] }
}

/** `previous` is the harmony of the phrase before; without it the phrase starts directly in its state. */
export function createPhrase(ctx: ComposeContext, index: number, previous: PhraseHarmony | null = null, start = 0): PhraseState {
  const { params, preset, seed } = ctx
  const harmony = params.mood
    ? planHarmony(
        {
          profile: preset.mood,
          tonality: ctx.tonality,
          mood: params.mood,
          tensionLevel: params.tensionLevel,
          richness: preset.richness,
          register: preset.atmos.register,
        },
        previous,
      )
    : null
  const feeling = feelingOf(ctx, harmony)
  // What returns is remembered: under the Mood Engine the parts are written once per section.
  const written = harmony ? index - (index % PHRASES_PER_SECTION) : index
  const stream = (id: InstrumentId): Rng => createRng(hashSeed(seed, written, STREAM[id]))
  return {
    index,
    start,
    harmony,
    progression: harmony ? harmony.bars.map((bar) => bar.degree) : progressionFor(preset, params.tensionLevel),
    tensionLevel: params.tensionLevel,
    bass: createBass(ctx, stream('bass'), feeling),
    lead: writeMelody(ctx, index, harmony),
    arp: createArp(ctx, stream('arp'), feeling),
    perc: createPerc(ctx, stream('perc'), feeling, index, harmony?.from != null),
    hats: createHats(ctx, stream('hats'), feeling),
    atmos: {
      level: params.drives.atmos.level,
      size: 3 + (params.tensionLevel >= 1 ? 1 : 0) + (params.tensionLevel >= 3 ? 1 : 0) + (preset.richness ?? 0),
    },
  }
}

function writeMelody(ctx: ComposeContext, index: number, harmony: PhraseHarmony | null): PhraseState['lead'] {
  const stream = (from: number) => {
    // Every wish for another melody opens a new series of streams; the first series does without a number.
    const wishes = ctx.hook ? [ctx.hook] : []
    return createRng(hashSeed(ctx.seed, from, STREAM.lead, ...wishes))
  }
  const feeling = feelingOf(ctx, harmony)
  if (!feeling || !harmony) return createLead(ctx, stream(index))
  const position = index % PHRASES_PER_SECTION
  // The third phrase brings another melody before the first one comes home. Neutral is hypnotic and has only one.
  const contrast = position === 2 && harmony.emotion !== 'neutral'
  const returns = feeling.vibe.melody.form !== 'free' && !contrast
  return createHook(ctx, stream(returns ? index - position : index), feeling)
}

/** The same phrase with the melody that `ctx.hook` stands for. */
export function withNewMelody(ctx: ComposeContext, phrase: PhraseState): PhraseState {
  return { ...phrase, lead: writeMelody(ctx, phrase.index, phrase.harmony) }
}

/** Notes a bass line under moving chords is made of, in scale steps above the root. */
function bassPool(role: BassRole, intervals: readonly number[], unlocked: number): readonly number[] {
  switch (role) {
    case 'anchor':
      return intervals.slice(0, unlocked).filter((interval) => STABLE_BASS.includes(interval))
    case 'riff':
      return [0, 0, 7, 4, 6]
    case 'walk':
      return [0, 2, 4, 4, 7]
    case 'free':
      return [...intervals, 2, 3, 6, 9]
    case 'octaves':
      return [0]
  }
}

/** Root, fifth and octave. */
const STABLE_BASS = [0, 4, 7]

function createBass(ctx: ComposeContext, rng: Rng, feeling: Feeling | null): BassPhrase {
  const spec = ctx.preset.bass
  const drive = ctx.params.drives.bass
  const steps = spec.rhythms[playedLevel('bass', drive.level, feeling?.params ?? null)]
  const role = feeling?.vibe.bass ?? null

  // Stronger momentum unlocks more adventurous intervals.
  const unlocked = Math.min(spec.intervals.length, 2 + drive.level)
  // Under moving chords the bass has to say which chord it is.
  const pool = feeling
    ? [...bassPool(feeling.vibe.bass, spec.intervals, unlocked), ...feeling.expression.bass]
    : spec.intervals.slice(0, unlocked)
  const tail = steps.slice(1).map(() => rng.pick(pool))
  if (role === 'octaves') {
    tail.forEach((_, i) => (tail[i] = i % 2 === 0 ? scaleLength(ctx.tonality) : 0))
  } else if (drive.colorLevel === 2 && tail.length > 0) {
    // A volatile source throws in one octave jump.
    tail[rng.int(tail.length)] += scaleLength(ctx.tonality)
  }
  // Momentum direction shapes the line: it climbs when momentum is up and sinks when it is down.
  if (role !== 'octaves') {
    if (drive.direction === 1) tail.sort((a, b) => a - b)
    if (drive.direction === -1) tail.sort((a, b) => b - a)
  }

  return {
    steps,
    offsets: [0, ...tail],
    thresholds: steps.map((_, i) => (i === 0 ? 0 : rng.next() * 0.6)),
    velocities: steps.map((_, i) => (i === 0 ? 0.92 : 0.68 + rng.next() * 0.16)),
    turnaround: drive.direction === -1 ? 1 : -1,
  }
}

/** Weighted choice of onsets without replacement, keeping neighbours apart. Most important first. */
function drawOnsets(rng: Rng, stepWeights: StepGrid, steps: number, count: number): number[] {
  const weights = Array.from({ length: steps }, (_, i) => stepWeights[i % STEPS_PER_BAR])
  weights[0] *= 1.5
  const onsets: number[] = []
  for (let n = 0; n < count; n++) {
    const total = weights.reduce((a, b) => a + b, 0)
    if (total <= 0) break
    let pick = rng.next() * total
    let chosen = 0
    for (let i = 0; i < steps; i++) {
      pick -= weights[i]
      if (pick <= 0) {
        chosen = i
        break
      }
    }
    onsets.push(chosen)
    for (const i of [chosen - 1, chosen, chosen + 1]) if (i >= 0 && i < steps) weights[i] = 0
  }
  return onsets
}

/** One step of a melodic walk, reflected at the edges of its range. */
function walk(degree: number, move: number, low: number, high: number): number {
  let next = degree + move
  if (next > high) next = high - (next - high)
  if (next < low) next = low + (low - next)
  return Math.max(low, Math.min(high, next))
}

/** The melody while the Mood Engine is off: a free walk over two bars. */
function createLead(ctx: ComposeContext, rng: Rng): PhraseState['lead'] {
  const spec = ctx.preset.lead
  const drive = ctx.params.drives.lead
  const motifSteps = STEPS_PER_BAR * 2
  const onsets = drawOnsets(rng, spec.stepWeights, motifSteps, leadNoteCount(ctx.preset, drive.level, null)).sort((a, b) => a - b)

  // The price direction biases the walk up or down.
  const span = leadSpan(ctx.preset, drive.colorLevel, null)
  const low = -Math.floor(span / 2)
  const upChance = 0.5 + 0.3 * drive.direction
  const leaps = ctx.params.tensionLevel >= 2 ? [1, 1, 2, 2, 3, 4] : [1, 1, 1, 2, 2, 3]
  let degree = rng.pick([0, 2, 4])
  const notes = onsets.map((step, i): LeadNote => {
    if (i > 0) degree = walk(degree, (rng.chance(upChance) ? 1 : -1) * rng.pick(leaps), low, low + span)
    const gap = (onsets[i + 1] ?? motifSteps) - step
    const wanted = spec.length[0] + (spec.length[1] - spec.length[0]) * rng.next()
    return {
      step,
      degree,
      length: Math.max(0.5, Math.min(wanted, gap)),
      velocity: (i === 0 ? 0.85 : 0.6 + rng.next() * 0.2) * (0.8 + 0.2 * drive.energy),
    }
  })

  // The second half of the phrase answers the first by moving its last note.
  return { notes, answerShift: (drive.direction === -1 ? -1 : 1) * rng.pick([1, 2]) }
}

/**
 * The melody under the Mood Engine: a one-bar hook, played in every bar while the chords
 * move below it. `writeLead` bends it to each chord. The hook is always written with all
 * its notes and the market decides how many of them play, so a busier market fills in the
 * same tune instead of replacing it. The vibe can leave every second bar empty (`call`) or
 * let the melody run over two bars (`free`).
 */
function createHook(ctx: ComposeContext, rng: Rng, { params, expression, strength, vibe }: Feeling): PhraseState['lead'] {
  const spec = ctx.preset.lead
  const drive = ctx.params.drives.lead
  const { melody } = vibe
  const motifSteps = STEPS_PER_BAR * 2
  const cell = melody.form === 'free' ? motifSteps : STEPS_PER_BAR
  const most = Math.min(melody.maxNotes, spec.notes[1])
  const ranked = drawOnsets(rng, melody.stepWeights ?? spec.stepWeights, cell, melody.form === 'hook' ? Math.ceil(most / 2) : most)

  const span = leadSpan(ctx.preset, drive.colorLevel, params)
  const register = Math.round(expression.register * strength) + melody.register
  const low = register - Math.floor(span / 2)
  const high = low + span
  // The coin and the mood both pull at the melody; the mood pulls harder.
  const upChance = 0.5 + 0.15 * drive.direction + 0.3 * expression.contour
  // Falling phrases need room below, rising ones above.
  const offset = rng.int(3)
  const start = expression.contour < 0 ? high - (offset % 2) : expression.contour > 0 ? low + (offset % 2) : register + 2 * offset
  let degree = Math.max(low, Math.min(high, start))
  const tune = new Map(
    [...ranked]
      .sort((a, b) => a - b)
      .map((step, i) => {
        const move = (rng.chance(upChance) ? 1 : -1) * rng.pick(expression.steps)
        if (i > 0) degree = walk(degree, move, low, high)
        return [step, { degree, sustain: rng.next(), accent: rng.next() }] as const
      }),
  )

  const count = leadNoteCount(ctx.preset, drive.level, params)
  // A hook fills both bars. An odd number leaves one note out of the second: call and response.
  const cells = melody.form === 'hook' ? [Math.ceil(count / 2), Math.floor(count / 2)] : [count]
  const onsets = cells.flatMap((size, i) =>
    ranked
      .slice(0, size)
      .sort((a, b) => a - b)
      .map((step) => i * cell + step),
  )
  const played = (step: number) => (melody.late && step % 4 === 0 ? step + 1 : step)
  const notes = onsets.map((step, i): LeadNote => {
    const note = tune.get(step % cell)!
    const gap = (i + 1 < onsets.length ? played(onsets[i + 1]) : motifSteps) - played(step)
    const sustain = expressed(ctx.preset, expression.sustain) * melody.sustain
    const wanted = (spec.length[0] + (spec.length[1] - spec.length[0]) * note.sustain) * sustain
    return {
      step: played(step),
      degree: note.degree,
      length: Math.max(0.5, Math.min(wanted, gap)),
      velocity: (i === 0 ? 0.85 : 0.6 + note.accent * 0.2) * (0.8 + 0.2 * drive.energy),
    }
  })

  const falls = expression.contour !== 0 ? expression.contour < 0 : drive.direction === -1
  return { notes, answerShift: (falls ? -1 : 1) * rng.pick([1, 2]) }
}

function createArp(ctx: ComposeContext, rng: Rng, feeling: Feeling | null): PhraseState['arp'] {
  const spec = ctx.preset.arp
  const drive = ctx.params.drives.arp
  const gates = spec.gates[playedLevel('arp', drive.level, feeling?.params ?? null)]
  const rich = (ctx.preset.richness ?? 0) > 0
  return {
    gates,
    thresholds: gates.map((_, step) => (1 - STEP_WEIGHT[step]) * 0.5 + rng.next() * 0.3),
    order: drive.direction,
    octaves: arpOctaves(ctx.preset, drive.colorLevel, feeling?.params ?? null),
    chord: feeling
      ? (feeling.vibe.arpeggio ?? feeling.expression.arpeggio).slice(0, ctx.params.tensionLevel >= 1 || rich ? 4 : 3)
      : chordDegrees(0, ctx.params.tensionLevel >= 2 || rich ? 4 : 3),
  }
}

/** Highest notes under the Mood Engine: wide, bright chords and climbing melodies must not turn shrill. */
const ARP_CEILING = 96
const LEAD_CEILING = 100

function createPerc(ctx: ComposeContext, rng: Rng, feeling: Feeling | null, index: number, leading: boolean): PhraseState['perc'] {
  const spec = ctx.preset.drums
  const drive = ctx.params.drives.perc
  const pulses = Math.round(spec.percPulses[0] + (spec.percPulses[1] - spec.percPulses[0]) * (drive.level / 4))
  const pattern = euclid(pulses, STEPS_PER_BAR, rng.int(STEPS_PER_BAR))
  const hits: PercHit[] = []
  pattern.forEach((on, step) => {
    if (!on) return
    hits.push({
      step,
      sound: rng.chance(0.5) ? 'percA' : 'percB',
      // Hits that land on a kick are tucked underneath it.
      velocity: (spec.kick[step] > 0 ? 0.35 : 0.5) + rng.next() * 0.2,
      threshold: rng.next() * 0.7,
    })
  })
  const thresholds = (weights: StepGrid) => weights.map((weight) => (weight > 0 ? 1 - weight + (rng.next() - 0.5) * 0.2 : 2))
  const interval = fillInterval(ctx.preset, drive.colorLevel, feeling?.params ?? null)
  // A burst gets a fill of its own, and so does the way into a new mood.
  const special = leading || (feeling !== null && feeling.params.surge !== 0)
  return {
    clap: drive.level >= spec.clapFromLevel,
    ghostThresholds: thresholds(spec.kickGhost),
    snareThresholds: spec.snareGhost ? thresholds(spec.snareGhost) : null,
    hits,
    fills: interval !== null && (special || (index + 1) % interval === 0),
    pushed: drive.direction === 1,
  }
}

function createHats(ctx: ComposeContext, rng: Rng, feeling: Feeling | null): PhraseState['hats'] {
  const spec = ctx.preset.hats
  const drive = ctx.params.drives.hats
  return {
    grid: spec.grids[Math.min(drive.level, spec.grids.length - 1)],
    thresholds: Array.from({ length: STEPS_PER_BAR }, (_, step) => {
      if (step % 4 === 2) return 0 // the off-beat is the backbone
      if (step % 4 === 0) return 0.2 + rng.next() * 0.2
      return 0.4 + rng.next() * 0.3
    }),
    open: openHatsEnabled(drive.colorLevel, feeling?.params ?? null),
    accentOffbeat: drive.direction !== -1,
    accent: 0.15 + 0.175 * drive.colorLevel + (feeling ? 0.05 * (feeling.params.energyLevel - 2) : 0),
    rolls: spec.rolls && drive.level >= 3,
  }
}

// ---------------------------------------------------------------------------
// Bar level
// ---------------------------------------------------------------------------

export function composeBar(ctx: ComposeContext, phrase: PhraseState, bar: number): BarPattern {
  const barInPhrase = ((bar % BARS_PER_PHRASE) + BARS_PER_PHRASE) % BARS_PER_PHRASE
  const chordDegree = phrase.progression[barInPhrase % phrase.progression.length]
  const harmony = phrase.harmony
  const tonality = harmony?.bars[barInPhrase].tonality ?? ctx.tonality
  const sectionBars = BARS_PER_PHRASE * PHRASES_PER_SECTION
  const frame: BarFrame = {
    ctx,
    phrase,
    bar,
    barInPhrase,
    chordDegree,
    tonality,
    lastOfPhrase: barInPhrase === BARS_PER_PHRASE - 1,
    lastOfSection: bar % sectionBars === sectionBars - 1,
  }

  const events: NoteEvent[] = []
  const held: number[] = []
  const writers: Record<InstrumentId, (frame: BarFrame, out: NoteEvent[]) => void> = {
    perc: writePerc,
    hats: writeHats,
    bass: writeBass,
    lead: writeLead,
    arp: writeArp,
    atmos: (f, out) => writeAtmos(f, out, held),
  }
  for (const id of INSTRUMENTS) {
    // An instrument whose data source is stale stays silent rather than inventing notes.
    if (ctx.params.drives[id].presence < 0.05) continue
    writers[id](frame, events)
  }
  const feeling = feelingOf(ctx, harmony)
  if (feeling && harmony) {
    const next = harmony.bars[barInPhrase + 1]?.tonality ?? null
    for (const event of events) {
      if (event.drum) continue
      express(event, feeling)
      // Pads are planned across bars; everything else must not ring into a mode it does not belong to.
      const planned = event.instrument === 'atmos' && ctx.preset.atmos.style === 'pad'
      const crosses = !planned && event.step + event.length > STEPS_PER_BAR
      if (crosses && next && !isInScale(event.midi, next)) event.length = STEPS_PER_BAR - event.step
    }
  }
  for (const event of events) event.velocity = clampVelocity(event.velocity)
  events.sort((a, b) => a.step - b.step)
  return { bar, phrase: phrase.index, barInPhrase, chordDegree, tonality, harmony, events, held }
}

/** Dynamics of a tonal note: how loud state and vibe want it, and how hard it leans on the strong beats. */
function express(event: NoteEvent, { expression, strength, vibe }: Feeling): void {
  const level = (1 + (expression.dynamics - 1) * strength) * (vibe.balance[event.instrument] ?? 1)
  event.velocity *= level * (1 + expression.contrast * strength * (STEP_WEIGHT[event.step] - 0.6))
}

interface BarFrame {
  ctx: ComposeContext
  phrase: PhraseState
  bar: number
  barInPhrase: number
  chordDegree: number
  tonality: Tonality
  lastOfPhrase: boolean
  lastOfSection: boolean
}

function drum(sound: DrumSound, instrument: InstrumentId, step: number, velocity: number, length = 1): NoteEvent {
  return { instrument, step, midi: DRUM_MIDI[sound], drum: sound, velocity, length }
}

/** Velocity of the quiet snares: felt more than heard. */
const GHOST_SNARE = 0.3

function writePerc({ ctx, phrase, lastOfPhrase, lastOfSection }: BarFrame, out: NoteEvent[]): void {
  const spec = ctx.preset.drums
  const drive = ctx.params.drives.perc
  const perc = phrase.perc
  const gate = densityGate(ctx.params.density)
  const lift = 0.88 + 0.12 * drive.energy
  const intensity = drive.energy * 0.75 + ctx.params.density * 0.25
  const ghostIntensity = clamp01(intensity + (perc.pushed ? 0.2 : 0))
  const backbeat = spec.backbeat ?? 'clap'

  const fill = lastOfPhrase && perc.fills
  const sectionBreak = lastOfSection && spec.sectionBreak && drive.level >= 2
  const fillFrom = !fill ? STEPS_PER_BAR : spec.fill === 'roll' ? (lastOfSection ? 8 : drive.level >= 4 ? 12 : 13) : 14

  for (let step = 0; step < STEPS_PER_BAR; step++) {
    const breakHere = sectionBreak && step >= 12
    if (spec.kick[step] > 0) {
      if (!breakHere) out.push(drum('kick', 'perc', step, spec.kick[step] * lift))
    } else if (ghostIntensity >= perc.ghostThresholds[step] && !breakHere) {
      out.push(drum('kick', 'perc', step, 0.6 * lift))
    }
    if (step >= fillFrom) continue
    if (perc.clap && spec.clap[step] > 0) {
      out.push(drum(backbeat, 'perc', step, spec.clap[step] * lift))
    } else if (perc.snareThresholds && intensity >= perc.snareThresholds[step]) {
      out.push(drum(backbeat, 'perc', step, GHOST_SNARE * lift))
    }
  }

  for (const hit of perc.hits) {
    if (hit.step >= fillFrom || gate < hit.threshold) continue
    out.push(drum(hit.sound, 'perc', hit.step, hit.velocity * lift))
  }

  if (fill && spec.fill === 'roll') {
    // A roll that tightens from eighths to sixteenths and grows louder into the next phrase.
    for (let step = fillFrom; step < STEPS_PER_BAR; step++) {
      if (step < 12 && step % 2 === 1) continue
      const progress = (step - fillFrom) / Math.max(1, STEPS_PER_BAR - 1 - fillFrom)
      // A broken beat hangs on its snare: a roll may surround the backbeat, but not weaken it.
      const anchor = spec.backbeat && perc.clap ? spec.clap[step] * lift : 0
      out.push(drum(step % 2 === 0 ? backbeat : 'percA', 'perc', step, Math.max(anchor, 0.35 + 0.45 * progress)))
    }
  } else if (fill && spec.fill === 'sparse') {
    out.push(drum('percB', 'perc', 14, 0.5), drum('percA', 'perc', 15, 0.6))
  }
}

function writeHats({ ctx, phrase, lastOfPhrase }: BarFrame, out: NoteEvent[]): void {
  const spec = ctx.preset.hats
  const drive = ctx.params.drives.hats
  const hats = phrase.hats
  const gate = densityGate(ctx.params.density)
  const lift = 0.8 + 0.2 * drive.energy

  for (let step = 0; step < STEPS_PER_BAR; step++) {
    const accented = hats.accentOffbeat ? step % 4 === 2 : step % 4 === 0
    const accent = accented ? 1 + hats.accent : 1
    if (hats.open && spec.open[step] > 0) {
      out.push(drum('hatOpen', 'hats', step, spec.open[step] * accent * lift, 2))
      continue
    }
    const velocity = hats.grid[step]
    if (velocity <= 0 || gate < hats.thresholds[step]) continue
    const event = drum('hatClosed', 'hats', step, velocity * accent * lift, 0.5)
    // A short roll on the very last step pulls into the next phrase.
    if (hats.rolls && lastOfPhrase && step === STEPS_PER_BAR - 1) event.ratchet = drive.level >= 4 ? 3 : 2
    out.push(event)
  }
}

/** Lowest bass note: E1, the open string of a bass guitar. */
const BASS_FLOOR = 28

/** A semitone above or below the root, in any octave: down there it hides the chord. */
function soursBass(tonality: Tonality, root: number, degree: number): boolean {
  const interval = (((degreeToMidi(tonality, degree, 0) - degreeToMidi(tonality, root, 0)) % 12) + 12) % 12
  return interval === 1 || interval === 11
}

/** The bass note that leads from one chord to the next: a step away from it, on the near side. */
function walkingStep(root: number, next: number): number {
  // Where the chord stays, its fifth below keeps the line moving.
  if (next === root) return root - 3
  return next + (next > root ? -1 : 1)
}

function writeBass({ ctx, phrase, barInPhrase, chordDegree, tonality, lastOfPhrase }: BarFrame, out: NoteEvent[]): void {
  const spec = ctx.preset.bass
  const drive = ctx.params.drives.bass
  const bass = phrase.bass
  const length = scaleLength(tonality)
  const gate = densityGate(ctx.params.density)
  const tonic = tonicNear(tonality, 35)
  // Chords above the subdominant are voiced below the tonic to keep the bass low.
  const lowRoot = (degree: number) => (degree > 3 ? degree - length : degree)
  const rootDegree = lowRoot(chordDegree)
  const role = phrase.harmony && VIBES[phrase.harmony.vibe].bass
  // A figure keeps its shape: where the root would be too low, the whole figure moves up with it.
  const lift = (root: number) => (role && role !== 'anchor' && degreeToMidi(tonality, root, tonic) < BASS_FLOOR ? 12 : 0)

  const played = bass.steps.map((_, i) => gate >= bass.thresholds[i])
  bass.steps.forEach((step, i) => {
    if (!played[i]) return
    const isLast = i === bass.steps.length - 1
    const turns = lastOfPhrase && isLast && i > 0
    let degree = rootDegree + (turns ? bass.turnaround : bass.offsets[i])
    // Every loop returns to the tonic, so its last bass note is the one of the chord that leads there.
    if (turns && phrase.harmony) degree = snapToChord(bass.turnaround, chordDegree, tonality)
    let shift = lift(rootDegree)
    if (role === 'walk' && isLast && i > 0) {
      const next = lowRoot(phrase.progression[(barInPhrase + 1) % phrase.progression.length])
      degree = walkingStep(rootDegree, next)
      shift = lift(next)
    } else if (role && soursBass(tonality, rootDegree, degree)) {
      degree = rootDegree
    }
    let midi = degreeToMidi(tonality, degree, tonic) + shift
    while (midi < BASS_FLOOR) midi += 12
    while (midi > 55) midi -= 12

    let next = STEPS_PER_BAR
    for (let j = i + 1; j < bass.steps.length; j++) {
      if (played[j]) {
        next = bass.steps[j]
        break
      }
    }
    const gap = next - step
    out.push({
      instrument: 'bass',
      step,
      midi,
      velocity: bass.velocities[i] * (0.85 + 0.15 * drive.energy),
      length: spec.legato ? gap : Math.min(spec.length, gap),
    })
  })
}

/** A melody note of this many sixteenths is heard as part of the chord, not as a passing note. */
const HELD_STEPS = 2

function writeLead({ ctx, phrase, barInPhrase, chordDegree, tonality }: BarFrame, out: NoteEvent[]): void {
  const spec = ctx.preset.lead
  const { notes, answerShift } = phrase.lead
  const length = scaleLength(tonality)
  const tonic = tonicNear(tonality, spec.register)
  const motifBar = barInPhrase % 2
  const isAnswer = barInPhrase >= 2
  const melody = phrase.harmony ? VIBES[phrase.harmony.vibe].melody : null
  // The quietest markets leave the second half of the phrase open.
  if (isAnswer && ctx.params.mood?.energyLevel === 0) return

  notes.forEach((note, i) => {
    if (Math.floor(note.step / STEPS_PER_BAR) !== motifBar) return
    const step = note.step % STEPS_PER_BAR
    const isLast = i === notes.length - 1
    let degree = note.degree + (isAnswer && isLast ? answerShift : 0) + (melody?.climb[barInPhrase] ?? 0)
    // Strong beats and phrase endings land on a chord tone; weak beats may pass through any scale note.
    // Under the Mood Engine only short notes may pass: whatever is held, harmonized or rubs moves to the chord.
    // A free melody may also stay on other notes, as long as they don't rub.
    const settles = melody !== null && melody.form !== 'free' && (note.length >= HELD_STEPS || spec.harmony > 0)
    const exposed = settles || (melody !== null && rubsAgainstChord(degree, chordDegree, tonality))
    if (step % 4 === 0 || isLast || exposed) degree = snapToChord(degree, chordDegree, tonality)
    while (melody && degreeToMidi(tonality, degree, tonic) > LEAD_CEILING) degree -= length

    out.push({ instrument: 'lead', step, midi: degreeToMidi(tonality, degree, tonic), velocity: note.velocity, length: note.length })

    // Optional chord notes stacked under the melody (stab voicing).
    let added = 0
    for (let below = degree - 1; added < spec.harmony && below > degree - 2 * length; below--) {
      const relative = (((below - chordDegree) % length) + length) % length
      if (relative !== 0 && relative !== 2 && relative !== 4) continue
      out.push({
        instrument: 'lead',
        step,
        midi: degreeToMidi(tonality, below, tonic),
        velocity: note.velocity * 0.85,
        length: note.length,
      })
      added++
    }
  })
}

function writeArp({ ctx, phrase, chordDegree, tonality }: BarFrame, out: NoteEvent[]): void {
  const spec = ctx.preset.arp
  const drive = ctx.params.drives.arp
  const arp = phrase.arp
  const length = scaleLength(tonality)
  const gate = densityGate(ctx.params.density)
  const tonic = tonicNear(tonality, spec.register)

  // The Mood Engine keeps all chords of a loop in the same octave, so the figure turns with them instead of jumping.
  const chord = phrase.harmony
    ? fittingSteps(tonality, chordDegree, arp.chord).map((step) => (chordDegree + step) % length)
    : arp.chord.map((step) => chordDegree + step)
  const rising: number[] = []
  for (let octave = 0; octave < arp.octaves; octave++) for (const d of chord) rising.push(d + octave * length)
  rising.sort((a, b) => a - b)
  const sequence =
    arp.order === 1 ? rising : arp.order === -1 ? [...rising].reverse() : [...rising, ...rising.slice(1, -1).reverse()]

  let index = 0
  for (let step = 0; step < STEPS_PER_BAR; step++) {
    if (arp.gates[step] <= 0) continue
    // The sequence advances on every gate, so thinning the pattern never changes the remaining pitches.
    const degree = sequence[index % sequence.length]
    const accent = index % 3 === 0
    index++
    if (gate < arp.thresholds[step]) continue
    let midi = degreeToMidi(tonality, degree, tonic)
    while (phrase.harmony && midi > ARP_CEILING) midi -= 12
    out.push({
      instrument: 'arp',
      step,
      midi,
      velocity: (accent ? 0.8 : 0.55) * (0.8 + 0.2 * drive.energy),
      length: spec.length,
    })
  }
}

function writeAtmos({ ctx, phrase, barInPhrase, chordDegree, tonality }: BarFrame, out: NoteEvent[], held: number[]): void {
  const spec = ctx.preset.atmos
  const drive = ctx.params.drives.atmos
  const length = scaleLength(tonality)
  const tonic = tonicNear(tonality, spec.register)
  const root = chordDegree > 3 ? chordDegree - length : chordDegree
  // Open voicing: root, fifth, third an octave up, then seventh and ninth as tension rises.
  const open = [0, 4, 2 + length, 6, 8]
  // Where sevenths and ninths belong to the genre, the sour ones are left out here as well.
  const steps = ctx.preset.richness ? fittingSteps(tonality, chordDegree, open) : open
  const plain = steps.slice(0, phrase.atmos.size).map((step) => root + step)
  const planned = phrase.harmony?.bars
  const voicing = planned?.[barInPhrase].voicing ?? plain.map((degree) => degreeToMidi(tonality, degree, tonic))

  if (spec.style === 'pad') {
    const progression = phrase.progression
    /** Whether a bar still holds the chord of the bar before it. */
    const holds = (bar: number) =>
      planned
        ? planned[bar].voicing.join() === planned[bar - 1].voicing.join()
        : progression[bar] === progression[bar - 1]
    if (barInPhrase > phrase.start && holds(barInPhrase)) {
      held.push(...voicing)
      return
    }
    let bars = 1
    while (barInPhrase + bars < BARS_PER_PHRASE && holds(barInPhrase + bars)) bars++
    for (const midi of voicing) {
      out.push({
        instrument: 'atmos',
        step: 0,
        midi,
        velocity: 0.45 + 0.25 * drive.energy,
        length: bars * STEPS_PER_BAR - 0.5,
      })
    }
    return
  }

  // Dub-style stabs: more hits as market-wide volume rises.
  const level = phrase.atmos.level
  const hits = level === 0 ? 0 : level === 1 ? (barInPhrase % 2 === 0 ? 1 : 0) : level <= 2 ? 1 : level === 3 ? 2 : 3
  for (const step of spec.steps.slice(0, hits)) {
    for (const midi of voicing) {
      out.push({
        instrument: 'atmos',
        step,
        midi,
        velocity: 0.55 + 0.25 * drive.energy,
        length: spec.length,
      })
    }
  }
}
