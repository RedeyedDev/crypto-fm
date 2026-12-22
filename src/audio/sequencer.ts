import { composeBar, createPhrase } from '../music/composer'
import type { ComposeContext, PhraseState } from '../music/composer'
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

  constructor(ctx: ComposeContext) {
    this.ctx = ctx
  }

  setParams(params: MusicParams): void {
    this.ctx = { ...this.ctx, params }
  }

  /** A new preset or key starts a fresh phrase at the next bar line. */
  setPreset(preset: PresetDefinition): void {
    this.ctx = { ...this.ctx, preset }
    this.phraseDirty = true
  }

  setTonality(tonality: Tonality): void {
    this.ctx = { ...this.ctx, tonality }
    this.phraseDirty = true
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
      const phraseIndex = Math.floor(bar / BARS_PER_PHRASE)
      if (!this.phrase || this.phrase.index !== phraseIndex || this.phraseDirty) {
        this.phrase = createPhrase(this.ctx, phraseIndex)
        this.phraseDirty = false
      }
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
}
