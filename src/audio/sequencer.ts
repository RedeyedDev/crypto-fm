import { composeBar, createPhrase, withNewMelody } from '../music/composer'
import type { ComposeContext, PhraseState } from '../music/composer'
import type { PhraseHarmony } from '../music/mood/harmony'
import type { PresetDefinition } from '../music/presets/types'
import type { Tonality } from '../music/theory'
import { BARS_PER_PHRASE, STEPS_PER_BAR } from '../music/types'
import type { BarPattern, MusicParams, NoteEvent } from '../music/types'

/** What happens on one sixteenth note. */
export interface StepFrame {
  /** Sixteenths since playback started. */
  absStep: number
  bar: number
  step: number
  /** Tempo in effect when the step was produced. */
  bpm: number
  events: NoteEvent[]
  /** The freshly composed bar, present on the first step of every bar. */
  pattern: BarPattern | null
}

/**
 * The musical clock's brain: it walks through sixteenth notes and asks the
 * composer for one bar at a time.
 *
 * It knows nothing about Web Audio. The audio engine calls `advance()` from its
 * transport callback, while market updates arrive through `setParams()` at their
 * own pace; a parameter change is simply picked up by the next bar or phrase.
 */
export class Sequencer {
  private ctx: ComposeContext
  private phrase: PhraseState | null = null
  private pattern: BarPattern | null = null
  private absStep = 0
  private phraseDirty = false
  private melodyDirty = false
  /** The harmony that is sounding, which the next phrase continues. */
  private harmony: PhraseHarmony | null = null
  /** The harmony the current phrase continued from, in case that phrase has to be written again. */
  private before: PhraseHarmony | null = null

  constructor(ctx: ComposeContext) {
    this.ctx = ctx
  }

  setParams(params: MusicParams): void {
    this.ctx = { ...this.ctx, params }
  }

  /** A new preset or key starts a fresh phrase at the next bar line, without a transition from the old harmony. */
  setPreset(preset: PresetDefinition): void {
    this.ctx = { ...this.ctx, preset }
    this.startOver()
  }

  setTonality(tonality: Tonality): void {
    this.ctx = { ...this.ctx, tonality }
    this.startOver()
  }

  private startOver(): void {
    this.phraseDirty = true
    this.harmony = null
    this.before = null
  }

  /** Another melody from the next bar line on. Everything else keeps playing as written. */
  newHook(): void {
    this.melodyDirty = true
  }

  /** The seed selects the variations; it only changes between runs. */
  setSeed(seed: number): void {
    this.ctx = { ...this.ctx, seed }
  }

  /** Rewinds to bar 1. */
  reset(): void {
    this.absStep = 0
    this.phrase = null
    this.pattern = null
    this.phraseDirty = false
    this.melodyDirty = false
    this.harmony = null
    this.before = null
    this.ctx = { ...this.ctx, hook: 0 }
  }

  /** The next step that `advance()` will return. */
  get position(): { absStep: number; bar: number; step: number } {
    return {
      absStep: this.absStep,
      bar: Math.floor(this.absStep / STEPS_PER_BAR),
      step: this.absStep % STEPS_PER_BAR,
    }
  }

  advance(): StepFrame {
    const absStep = this.absStep++
    const bar = Math.floor(absStep / STEPS_PER_BAR)
    const step = absStep % STEPS_PER_BAR

    let fresh: BarPattern | null = null
    if (step === 0 || !this.pattern) {
      this.phrase = this.nextPhrase(bar)
      this.pattern = composeBar(this.ctx, this.phrase, bar)
      fresh = this.pattern
    }

    return {
      absStep,
      bar,
      step,
      bpm: this.ctx.params.bpm,
      events: this.pattern.events.filter((event) => event.step === step),
      pattern: fresh,
    }
  }

  /** The phrase a bar belongs to: the current one, unless a new one begins or the listener changed something. */
  private nextPhrase(bar: number): PhraseState {
    const index = Math.floor(bar / BARS_PER_PHRASE)
    const current = this.phrase
    const { mood } = this.ctx.params
    // The market waits for the next phrase. A vibe chosen by hand is heard on the next bar, and so is
    // the Mood Engine itself: switched on or off, or without market data until just now.
    const newVibe = current?.harmony?.vibe !== mood?.vibe
    let phrase = current
    if (!phrase || phrase.index !== index || this.phraseDirty || newVibe) {
      if (current?.index !== index) this.before = this.harmony
      phrase = createPhrase(this.ctx, index, this.before, bar % BARS_PER_PHRASE)
      this.harmony = phrase.harmony
      this.phraseDirty = false
    }
    if (this.melodyDirty) {
      this.melodyDirty = false
      phrase = this.replaceMelody(phrase)
    }
    return phrase
  }

  /** Short hooks can turn out the same by chance, which would look like a broken button. */
  private replaceMelody(phrase: PhraseState): PhraseState {
    const tune = ({ lead }: PhraseState) => lead.notes.map((note) => `${note.step}:${note.degree}`).join()
    let next = phrase
    for (let attempt = 0; attempt < 8 && tune(next) === tune(phrase); attempt++) {
      this.ctx = { ...this.ctx, hook: (this.ctx.hook ?? 0) + 1 }
      next = withNewMelody(this.ctx, phrase)
    }
    return next
  }
}
