import { ambient } from './ambient'
import { cyberpunk } from './cyberpunk'
import { darkTechno } from './darkTechno'
import { deepHouse } from './deepHouse'
import { minimalTechno } from './minimalTechno'
import type { PresetDefinition, PresetId } from './types'

export type { PresetDefinition, PresetId } from './types'

/** Presets in the order they appear in the selector. */
export const PRESETS: readonly PresetDefinition[] = [minimalTechno, deepHouse, ambient, darkTechno, cyberpunk]

export const DEFAULT_PRESET_ID: PresetId = 'minimalTechno'

export function getPreset(id: PresetId): PresetDefinition {
  const preset = PRESETS.find((p) => p.id === id)
  if (!preset) throw new Error(`Unknown preset: ${id}`)
  return preset
}
