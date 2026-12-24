import { channelGains } from '../audio/mixer'
import type { ChannelState } from '../audio/mixer'
import type { AudioEngine } from '../audio/types'
import { clamp, clamp01 } from '../lib/math'
import { hashSeed } from '../lib/rng'
import type { MarketFeed } from '../market/feed'
import type { ScenarioId } from '../market/providers/scenarios'
import { ASSETS } from '../market/types'
import type { MarketMode, MarketSnapshot } from '../market/types'
import { describeProgression } from '../music/derive'
import { MarketMapper } from '../music/mapper'
import { EMOTION_LABELS, emotionIndex } from '../music/mood/emotions'
import type { MoodReport, MoodSettings } from '../music/mood/engine'
import { getPreset } from '../music/presets'
import type { PresetId } from '../music/presets'
import { clampBpm } from '../music/safety'
import { tonalityLabel } from '../music/theory'
import type { ScaleId, Tonality } from '../music/theory'
import { SENSITIVITY_MAX, SENSITIVITY_MIN } from '../music/types'
import type { BarPattern, InstrumentId, MappingId } from '../music/types'
import { MidiOutput } from '../recording/midiOut'
import { TakeRecorder, audioExtension, downloadBlob } from '../recording/takeRecorder'
import type { Take } from '../recording/takeRecorder'
import { encodeWav } from '../recording/wav'
import { HISTORY_LENGTH, MAX_EVENTS, MOOD_HISTORY_LENGTH, MOOD_SAMPLE_MS, emptyHistory, useStation } from '../store/station'
import type { MoodPoint, SeriesPoint } from '../store/station'

export interface StationDeps {
  feed: MarketFeed
  engine: AudioEngine
}

/**
 * Wires the independent modules together: market feed → mapper → audio engine,
 * with the store as the single place the UI reads from. Every control in the UI
 * calls one method here.
 */
export class Station {
  readonly engine: AudioEngine
  private readonly feed: MarketFeed
  private readonly mapper: MarketMapper
  private readonly recorder: TakeRecorder
  private readonly midiOut: MidiOutput
  private lastSnapshotAt: number | null = null

  constructor({ feed, engine }: StationDeps) {
    this.feed = feed
    this.engine = engine
    const s = useStation.getState()
    this.mapper = new MarketMapper({
      preset: getPreset(s.presetId),
      sensitivity: s.sensitivity,
      bpmAuto: s.bpmAuto,
      manualBpm: s.manualBpm,
      mood: s.mood,
    })
    this.recorder = new TakeRecorder({
      engine,
      onState: (recording, recordingSince) => useStation.setState({ recording, recordingSince }),
    })
    this.midiOut = new MidiOutput((midiPorts) => {
      const { midiPortId } = useStation.getState()
      const stillThere = midiPorts.some((p) => p.id === midiPortId)
      useStation.setState({ midiPorts })
      if (!stillThere) this.selectMidiPort(midiPorts[0]?.id ?? null)
    })
  }

  get midiSupported(): boolean {
    return this.midiOut.supported
  }

  /** Starts listening to the market. Audio waits for `play()`. Returns a cleanup function. */
  connect(): () => void {
    const unsubscribe = [
      this.feed.onStatus((statuses) => useStation.setState({ statuses })),
      this.feed.onSnapshot((snapshot) => this.handleSnapshot(snapshot)),
      this.engine.onStep((frame) => {
        useStation.setState(frame.pattern ? { step: frame.step, pattern: frame.pattern } : { step: frame.step })
        if (frame.pattern) this.logTransition(frame.pattern)
      }),
      this.engine.onSchedule((scheduled) => {
        this.recorder.handleFrame(scheduled)
        this.midiOut.send(scheduled, channelGains(useStation.getState().mix))
      }),
    ]
    this.feed.start(useStation.getState().mode)
    return () => {
      unsubscribe.forEach((off) => off())
      this.feed.stop()
      void this.stop()
    }
  }

  // --- Transport -----------------------------------------------------------

  async play(): Promise<void> {
    if (useStation.getState().playback !== 'stopped') return
    useStation.setState({ playback: 'starting', error: null })
    try {
      await this.engine.play(this.seedFromMarket())
      useStation.setState({ playback: 'playing' })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      useStation.setState({ playback: 'stopped', error: `Audio could not start: ${reason}` })
    }
  }

  async stop(): Promise<void> {
    if (useStation.getState().playback === 'stopped') return
    useStation.setState({ playback: 'stopped', pattern: null, step: -1 })
    this.midiOut.silence()
    // The engine fades out first, so a running take ends with the fade instead of a click.
    await this.engine.stop()
    await this.finishRecording()
  }

  setMasterVolume(volume: number): void {
    const masterVolume = clamp01(volume)
    useStation.setState({ masterVolume })
    this.engine.setMasterVolume(masterVolume)
  }

  // --- Music ---------------------------------------------------------------

  /** Loads a preset together with its key and mapping sensitivity. */
  setPreset(presetId: PresetId): void {
    const preset = getPreset(presetId)
    const manualBpm = (preset.bpmRange[0] + preset.bpmRange[1]) / 2
    const { bpmAuto } = useStation.getState()
    useStation.setState({ presetId, tonality: preset.tonality, sensitivity: preset.sensitivity, manualBpm })
    this.mapper.setTempo(bpmAuto, manualBpm)
    this.mapper.setSensitivity(preset.sensitivity)
    this.mapper.setPreset(preset)
    this.engine.setPreset(preset, preset.tonality)
  }

  setTonality(tonality: Tonality): void {
    useStation.setState({ tonality })
    this.engine.setTonality(tonality)
  }

  /** Choosing a scale by hand takes it out of the hands of the mood. */
  setScale(scale: ScaleId): void {
    this.setMood({ followMode: false })
    this.setTonality({ ...useStation.getState().tonality, scale })
  }

  // --- Mood ----------------------------------------------------------------

  setMood(change: Partial<Omit<MoodSettings, 'override'>>): void {
    const next = { ...useStation.getState().mood, ...change }
    this.applyMood({
      ...next,
      moodSensitivity: clamp(next.moodSensitivity, SENSITIVITY_MIN, SENSITIVITY_MAX),
      energySensitivity: clamp(next.energySensitivity, SENSITIVITY_MIN, SENSITIVITY_MAX),
    })
  }

  /** Another melody from the next bar on. Only the music under the Mood Engine has a hook to replace. */
  newHook(): void {
    const { playback, mood } = useStation.getState()
    if (playback === 'playing' && mood.enabled) this.engine.newHook()
  }

  /** Mood and Energy by hand, or null to follow the data again. Refused outside Simulation. */
  setMoodOverride(override: { mood: number; energy: number } | null): void {
    const { mode, mood } = useStation.getState()
    if (override && mode !== 'simulation') return
    this.applyMood({
      ...mood,
      override: override && { mood: clamp(override.mood, -100, 100), energy: clamp(override.energy, 0, 100) },
    })
  }

  private applyMood(mood: MoodSettings): void {
    useStation.setState({ mood })
    this.mapper.setMood(mood)
  }

  setBpmAuto(bpmAuto: boolean): void {
    const { params, manualBpm, presetId } = useStation.getState()
    // Taking over by hand starts from the tempo that is playing.
    const next = bpmAuto ? manualBpm : Math.round(clampBpm(params?.bpm ?? manualBpm, getPreset(presetId).bpmRange))
    useStation.setState({ bpmAuto, manualBpm: next })
    this.mapper.setTempo(bpmAuto, next)
  }

  setManualBpm(bpm: number): void {
    const { presetId } = useStation.getState()
    const manualBpm = clampBpm(bpm, getPreset(presetId).bpmRange)
    useStation.setState({ bpmAuto: false, manualBpm })
    this.mapper.setTempo(false, manualBpm)
  }

  setSensitivity(id: MappingId, value: number): void {
    const sensitivity = {
      ...useStation.getState().sensitivity,
      [id]: clamp(value, SENSITIVITY_MIN, SENSITIVITY_MAX),
    }
    useStation.setState({ sensitivity })
    this.mapper.setSensitivity(sensitivity)
  }

  // --- Mixer ---------------------------------------------------------------

  setChannelVolume(id: InstrumentId, volume: number): void {
    this.updateChannel(id, { volume: clamp01(volume) })
  }

  toggleMute(id: InstrumentId): void {
    this.updateChannel(id, { mute: !useStation.getState().mix[id].mute })
  }

  toggleSolo(id: InstrumentId): void {
    this.updateChannel(id, { solo: !useStation.getState().mix[id].solo })
  }

  // --- Market --------------------------------------------------------------

  /** The only way between live and simulated data: an explicit choice by the listener. */
  setMode(mode: MarketMode): void {
    if (mode === useStation.getState().mode) return
    // A mood set by hand belongs to the simulation and must not reach live data.
    this.setMoodOverride(null)
    this.startOver()
    useStation.setState({ mode })
    this.feed.setMode(mode)
  }

  /** Chooses the situation the simulated market is in, and starts it from the beginning. */
  setScenario(scenario: ScenarioId): void {
    const state = useStation.getState()
    if (scenario === state.scenario) return
    if (state.mode === 'simulation') this.startOver()
    useStation.setState({ scenario })
    this.feed.setScenario(scenario)
  }

  /** Forgets everything learned from one market before listening to another one. */
  private startOver(): void {
    this.lastSnapshotAt = null
    this.mapper.reset()
    useStation.setState({ snapshot: null, history: emptyHistory(), moodReport: null, moodHistory: [] })
  }

  clearEvents(): void {
    useStation.setState({ events: [] })
  }

  // --- Recording and MIDI --------------------------------------------------

  /** Starts a take on the next bar line (starting playback if needed), or ends the current one. */
  async toggleRecording(): Promise<void> {
    if (this.recorder.state !== 'idle') {
      await this.finishRecording()
      return
    }
    this.dismissLatestTake()
    this.recorder.arm()
    await this.play()
    if (useStation.getState().playback === 'stopped') await this.finishRecording()
  }

  downloadMidi(take: Take): void {
    downloadBlob(new Blob([take.midi], { type: 'audio/midi' }), `${take.name}.mid`)
    this.markSaved(take)
  }

  downloadAudio(take: Take): void {
    if (!take.audio) return
    downloadBlob(take.audio, `${take.name}.${audioExtension(take.audio.type)}`)
    this.markSaved(take)
  }

  async downloadWav(take: Take): Promise<void> {
    if (!take.audio) return
    const { channels, sampleRate } = await this.engine.decode(take.audio)
    downloadBlob(new Blob([encodeWav(channels, sampleRate)], { type: 'audio/wav' }), `${take.name}.wav`)
    this.markSaved(take)
  }

  removeTake(id: number): void {
    useStation.setState((s) => ({
      takes: s.takes.filter((t) => t.id !== id),
      savedTakeIds: s.savedTakeIds.filter((saved) => saved !== id),
      latestTakeId: s.latestTakeId === id ? null : s.latestTakeId,
    }))
  }

  /** Hides the notice about the finished take; the take itself stays in the list. */
  dismissLatestTake(): void {
    useStation.setState({ latestTakeId: null })
  }

  async setMidiEnabled(enabled: boolean): Promise<void> {
    if (!enabled) {
      this.midiOut.select(null)
      useStation.setState({ midiEnabled: false, midiPortId: null })
      return
    }
    try {
      await this.midiOut.enable()
      useStation.setState({ midiEnabled: true })
    } catch {
      useStation.setState({ midiEnabled: false, error: 'The browser did not allow access to MIDI devices.' })
    }
  }

  selectMidiPort(id: string | null): void {
    this.midiOut.select(id)
    useStation.setState({ midiPortId: id })
  }

  // -------------------------------------------------------------------------

  private handleSnapshot(snapshot: MarketSnapshot): void {
    const dtMs = this.lastSnapshotAt === null ? 0 : clamp(snapshot.time - this.lastSnapshotAt, 0, 5_000)
    this.lastSnapshotAt = snapshot.time
    const { params, mood, events } = this.mapper.update(snapshot, dtMs)
    this.engine.setParams(params)

    useStation.setState((s) => {
      const history = { ...s.history }
      // A stale price is not a flat price: skip the sample and leave the gap visible.
      for (const id of ASSETS) {
        const { price, stale } = snapshot.assets[id]
        if (price !== null && !stale) history[id] = append(s.history[id], snapshot.time, price)
      }
      if (!snapshot.global.stale) {
        history.MARKET = append(s.history.MARKET, snapshot.time, snapshot.global.raw.volumePerSec)
      }
      return {
        snapshot,
        history,
        params,
        moodReport: mood,
        moodHistory: sampleMood(s.moodHistory, snapshot.time, mood),
        events: events.length > 0 ? [...events.reverse(), ...s.events].slice(0, MAX_EVENTS) : s.events,
      }
    })
  }

  /** The mapper reports what the market asks for; this reports what the music does about it, when it does it. */
  private logTransition({ bar, barInPhrase, harmony }: BarPattern): void {
    if (barInPhrase !== 0 || !harmony?.from) return
    const { mode } = useStation.getState()
    const chords = describeProgression(harmony.bars.map(({ degree }) => degree))
    const arrival = harmony.bars[harmony.bars.length - 1].tonality
    const event = this.mapper.createEvent(
      {
        source: 'MARKET',
        metric: 'mood heard from',
        value: `bar ${bar + 1}`,
        norm: 0,
        direction: emotionIndex(harmony.emotion) > emotionIndex(harmony.from) ? 'up' : 'down',
        target: 'Harmony',
        effect: `${EMOTION_LABELS[harmony.from]} → ${EMOTION_LABELS[harmony.emotion]} over ${chords}, arriving in ${tonalityLabel(arrival).replace('#', '♯')}`,
        timing: 'now',
      },
      Date.now(),
      mode,
    )
    useStation.setState((s) => ({ events: [event, ...s.events].slice(0, MAX_EVENTS) }))
  }

  private updateChannel(id: InstrumentId, change: Partial<ChannelState>): void {
    const { mix } = useStation.getState()
    const next = { ...mix, [id]: { ...mix[id], ...change } }
    useStation.setState({ mix: next })
    this.engine.setMix(next)
  }

  private async finishRecording(): Promise<void> {
    const take = await this.recorder.finish()
    if (take) useStation.setState((s) => ({ takes: [take, ...s.takes], latestTakeId: take.id }))
  }

  private markSaved({ id }: Take): void {
    useStation.setState((s) => (s.savedTakeIds.includes(id) ? s : { savedTakeIds: [...s.savedTakeIds, id] }))
  }

  /** Every session gets its own variations, chosen by the prices at the moment of pressing Play. */
  private seedFromMarket(): number {
    const { snapshot } = useStation.getState()
    return hashSeed(...ASSETS.map((id) => Math.round((snapshot?.assets[id].price ?? 0) * 1e4)))
  }
}

/** Gaps in the data stay gaps: nothing is recorded while the market is silent. */
function sampleMood(points: MoodPoint[], time: number, report: MoodReport | null): MoodPoint[] {
  if (!report || report.status === 'stale') return points
  const last = points[points.length - 1]
  if (last && time - last.time < MOOD_SAMPLE_MS) return points
  const { mood, energy, status } = report
  return [...points.slice(-(MOOD_HISTORY_LENGTH - 1)), { time, mood, energy, manual: status === 'override' }]
}

function append(points: SeriesPoint[], time: number, value: number): SeriesPoint[] {
  return [...points.slice(-(HISTORY_LENGTH - 1)), { time, value }]
}
