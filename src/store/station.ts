import { create } from 'zustand'
import { DEFAULT_MASTER_VOLUME, defaultMix } from '../audio/mixer'
import type { MixState } from '../audio/mixer'
import type { AssetId, MarketMode, MarketSnapshot, ProviderStatus } from '../market/types'
import { ASSETS } from '../market/types'
import type { MappingEvent } from '../music/mapper'
import { DEFAULT_PRESET_ID, getPreset } from '../music/presets'
import type { PresetId } from '../music/presets'
import type { Tonality } from '../music/theory'
import type { BarPattern, MusicParams, Sensitivity } from '../music/types'
import type { MidiPort } from '../recording/midiOut'
import type { RecordingState, Take } from '../recording/takeRecorder'

/** Samples kept per series for the charts (one per snapshot, two per second). */
export const HISTORY_LENGTH = 240
export const MAX_EVENTS = 200

/** Price per asset; for MARKET the total traded volume per second. */
export type SeriesId = AssetId | 'MARKET'

export interface SeriesPoint {
  time: number
  value: number
}

export interface StationState {
  playback: 'stopped' | 'starting' | 'playing'
  error: string | null

  masterVolume: number
  presetId: PresetId
  tonality: Tonality
  bpmAuto: boolean
  manualBpm: number
  mix: MixState
  sensitivity: Sensitivity

  mode: MarketMode
  statuses: ProviderStatus[]
  snapshot: MarketSnapshot | null
  history: Record<SeriesId, SeriesPoint[]>

  params: MusicParams | null
  events: MappingEvent[]
  /** The bar being heard and the position in it, in step with the sound. */
  pattern: BarPattern | null
  step: number

  recording: RecordingState
  recordingSince: number | null
  takes: Take[]
  /** Takes downloaded in at least one format. The others are lost when the page closes. */
  savedTakeIds: number[]
  /** The take that has just been finished, until it is dismissed or the next one starts. */
  latestTakeId: number | null

  /** Pages playing right now, this one included. Null while the counter cannot be reached. */
  listeners: number | null

  midiEnabled: boolean
  midiPorts: MidiPort[]
  midiPortId: string | null
}

export function emptyHistory(): Record<SeriesId, SeriesPoint[]> {
  return Object.fromEntries([...ASSETS, 'MARKET'].map((id) => [id, []])) as unknown as Record<SeriesId, SeriesPoint[]>
}

export function initialState(): StationState {
  const preset = getPreset(DEFAULT_PRESET_ID)
  return {
    playback: 'stopped',
    error: null,
    masterVolume: DEFAULT_MASTER_VOLUME,
    presetId: preset.id,
    tonality: preset.tonality,
    bpmAuto: true,
    manualBpm: (preset.bpmRange[0] + preset.bpmRange[1]) / 2,
    mix: defaultMix(),
    sensitivity: preset.sensitivity,
    mode: 'live',
    statuses: [],
    snapshot: null,
    history: emptyHistory(),
    params: null,
    events: [],
    pattern: null,
    step: -1,
    recording: 'idle',
    recordingSince: null,
    takes: [],
    savedTakeIds: [],
    latestTakeId: null,
    listeners: null,
    midiEnabled: false,
    midiPorts: [],
    midiPortId: null,
  }
}

export const hasUnsavedTakes = (s: StationState): boolean => s.takes.some((take) => !s.savedTakeIds.includes(take.id))

/** Plain application state. All behaviour lives in `app/station.ts`. */
export const useStation = create<StationState>(initialState)
