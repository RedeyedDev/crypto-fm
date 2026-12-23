import { emotionIndex } from '../music/mood/emotions'
import type { EmotionId } from '../music/mood/emotions'
import type { MoodStatus } from '../music/mood/engine'
import { currentTonality } from '../music/derive'
import { getPreset } from '../music/presets'
import type { Tonality } from '../music/theory'
import { useStation } from '../store/station'

export interface HeardMood {
  /** The state in the music right now, or the one it would start in. */
  emotion: EmotionId
  /** The next state: already decided and waiting for its phrase, or not confirmed by the market yet. */
  next: { emotion: EmotionId; decided: boolean } | null
  tonality: Tonality
  status: MoodStatus
  mood: number
  energy: number
}

/** The mood as it can be heard. The market may be ahead of the music by up to a few phrases. Null while the engine is off. */
export function useHeardMood(): HeardMood | null {
  const enabled = useStation((s) => s.mood.enabled)
  const report = useStation((s) => s.moodReport)
  const params = useStation((s) => s.params)
  const pattern = useStation((s) => s.pattern)
  const chosen = useStation((s) => s.tonality)
  const preset = getPreset(useStation((s) => s.presetId))
  const target = params?.mood
  if (!enabled || !report || !target) return null

  // A phrase that leads elsewhere changes its mode at half-time.
  const harmony = pattern?.harmony
  const emotion = !harmony ? target.emotion : harmony.from && pattern.barInPhrase < 2 ? harmony.from : harmony.emotion
  const next =
    target.emotion !== emotion
      ? { emotion: target.emotion, decided: true }
      : report.candidate && emotionIndex(report.candidate) !== emotionIndex(emotion)
        ? { emotion: report.candidate, decided: false }
        : null
  return {
    emotion,
    next,
    tonality: pattern?.tonality ?? currentTonality(preset, chosen, params),
    status: report.status,
    mood: report.mood,
    energy: report.energy,
  }
}
