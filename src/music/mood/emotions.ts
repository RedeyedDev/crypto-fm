/** The five emotional states, from the darkest to the brightest. A creative reading of the market, not a forecast. */
export const EMOTIONS = ['despair', 'melancholy', 'neutral', 'optimism', 'euphoria'] as const
export type EmotionId = (typeof EMOTIONS)[number]

export const EMOTION_LABELS: Record<EmotionId, string> = {
  despair: 'Despair',
  melancholy: 'Melancholy',
  neutral: 'Neutral',
  optimism: 'Optimism',
  euphoria: 'Euphoria',
}

/** Mood scores that separate neighbouring states. */
export const EMOTION_BOUNDARIES = [-60, -20, 20, 60] as const

export const emotionIndex = (id: EmotionId): number => EMOTIONS.indexOf(id)

/** A score exactly on a boundary belongs to the calmer state, the one closer to Neutral. */
export function classifyMood(mood: number): EmotionId {
  if (mood < EMOTION_BOUNDARIES[0]) return 'despair'
  if (mood < EMOTION_BOUNDARIES[1]) return 'melancholy'
  if (mood <= EMOTION_BOUNDARIES[2]) return 'neutral'
  if (mood <= EMOTION_BOUNDARIES[3]) return 'optimism'
  return 'euphoria'
}

/**
 * The state for `mood` when coming from `previous`. A boundary has to be passed by
 * more than its margin, in either direction; `darker` and `brighter` are the margins
 * for moving down and up.
 */
export function nextEmotion(mood: number, previous: EmotionId, margins: { darker: number; brighter: number }): EmotionId {
  let index = emotionIndex(previous)
  while (index < EMOTIONS.length - 1 && mood > EMOTION_BOUNDARIES[index] + margins.brighter) index++
  while (index > 0 && mood < EMOTION_BOUNDARIES[index - 1] - margins.darker) index--
  return EMOTIONS[index]
}
