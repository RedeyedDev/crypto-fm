import { ambient } from './ambient'
import { cyberpunk } from './cyberpunk'
import { dancefloorDnb } from './dancefloorDnb'
import { darkTechno } from './darkTechno'
import { deepHouse } from './deepHouse'
import { liquidDnb } from './liquidDnb'
import { minimalTechno } from './minimalTechno'
import { neurofunk } from './neurofunk'
import type { PresetDefinition, PresetId } from './types'

export type { PresetDefinition, PresetId } from './types'

/** All genres. The dial in the interface sorts them by tempo. */
export const PRESETS: readonly PresetDefinition[] = [
  minimalTechno,
  deepHouse,
  ambient,
  darkTechno,
  cyberpunk,
  dancefloorDnb,
  neurofunk,
  liquidDnb,
]

export const DEFAULT_PRESET_ID: PresetId = 'minimalTechno'

export function getPreset(id: PresetId): PresetDefinition {
  const preset = PRESETS.find((p) => p.id === id)
  if (!preset) throw new Error(`Unknown preset: ${id}`)
  return preset
}
