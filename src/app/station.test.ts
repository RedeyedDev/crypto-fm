import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channelGains } from '../audio/mixer'
import { MarketFeed } from '../market/feed'
import type { MarketDataProvider, ProviderHandlers } from '../market/types'
import { hasUnsavedTakes, initialState, useStation } from '../store/station'
import { FakeEngine } from '../test/fakeEngine'
import { Station } from './station'

const state = () => useStation.getState()

/** A station whose live venue is controlled by the test; simulation is the real one. */
function setup() {
  let handlers: ProviderHandlers | null = null
  const live: MarketDataProvider = {
    id: 'binance',
    label: 'Binance',
    assets: ['BTC'],
    start: (h) => {
      handlers = h
    },
    stop: () => {},
  }
  const engine = new FakeEngine()
  const feed = new MarketFeed({ createLiveProviders: () => [live] })
  const station = new Station({ feed, engine })
  const disconnect = station.connect()
  const trade = (price: number) => handlers?.onTrade({ asset: 'BTC', price, size: 1, side: 'buy', time: 0 })
  return { engine, feed, station, disconnect, trade }
}

describe('Station', () => {
  let s: ReturnType<typeof setup>
  beforeEach(() => {
    vi.useFakeTimers()
    useStation.setState(initialState(), true)
    s = setup()
  })
  afterEach(() => {
    s.disconnect()
    vi.useRealTimers()
  })

  describe('Play and Stop', () => {
    it('plays, reports the position in step with the sound, and stops', async () => {
      expect(state().playback).toBe('stopped')
      await s.station.play()
      expect(state().playback).toBe('playing')
      expect(s.engine.playing).toBe(true)
      s.engine.advance(20)
      expect(state().step).toBe(3)
      expect(state().pattern?.bar).toBe(1)

      await s.station.stop()
      expect(state()).toMatchObject({ playback: 'stopped', step: -1, pattern: null })
      expect(s.engine.playing).toBe(false)
      expect(s.engine.advance(4)).toEqual([])
    })

    it('ignores repeated Play and Stop', async () => {
      await Promise.all([s.station.play(), s.station.play()])
      expect(state().playback).toBe('playing')
      await s.station.stop()
      await s.station.stop()
      expect(state().playback).toBe('stopped')
    })

    it('starts again from bar one', async () => {
      await s.station.play()
      s.engine.advance(40)
      await s.station.stop()
      await s.station.play()
      expect(s.engine.advance(1)[0]).toMatchObject({ bar: 0, step: 0 })
    })

    it('reports an audio failure instead of pretending to play', async () => {
      s.engine.failNextPlay = new Error('no audio device')
      await s.station.play()
      expect(state().playback).toBe('stopped')
      expect(state().error).toBe('Audio could not start: no audio device')
      await s.station.play()
      expect(state()).toMatchObject({ playback: 'playing', error: null })
    })

    it('keeps the market running while audio is stopped', () => {
      s.trade(60_000)
      vi.advanceTimersByTime(1_000)
      expect(state().snapshot?.assets.BTC.price).toBe(60_000)
      expect(state().playback).toBe('stopped')
    })

    it('derives the variation seed from market prices', async () => {
      s.trade(60_000)
      vi.advanceTimersByTime(500)
      await s.station.play()
      const first = s.engine.seed
      await s.station.stop()
      await s.station.play()
      expect(s.engine.seed).toBe(first)
      await s.station.stop()
      s.trade(60_001)
      vi.advanceTimersByTime(500)
      await s.station.play()
      expect(s.engine.seed).not.toBe(first)
    })
  })

  describe('Live and Simulation', () => {
    it('starts live and stays live and silent without data', () => {
      vi.advanceTimersByTime(60_000)
      expect(state().mode).toBe('live')
      expect(state().snapshot?.mode).toBe('live')
      expect(state().snapshot?.global.stale).toBe(true)
      const drives = Object.values(state().params!.drives)
      expect(drives.every((d) => d.presence === 0)).toBe(true)
    })

    it('switches on request, labels the data and drops the old history', () => {
      s.trade(60_000)
      vi.advanceTimersByTime(1_000)
      expect(state().history.BTC.length).toBeGreaterThan(0)

      s.station.setMode('simulation')
      expect(state()).toMatchObject({ mode: 'simulation', snapshot: null })
      expect(state().history.BTC).toEqual([])
      vi.advanceTimersByTime(20_000)
      expect(state().snapshot?.mode).toBe('simulation')
      expect(state().statuses.map((p) => p.id)).toEqual(['simulation'])
      expect(state().events.length).toBeGreaterThan(0)
      // Entries logged before the switch keep their "live" label; everything after it says "simulation".
      const newestLive = state().events.findIndex((e) => e.mode === 'live')
      expect(state().events[0].mode).toBe('simulation')
      expect(state().events.slice(newestLive).every((e) => e.mode === 'live')).toBe(true)
      expect(state().params!.drives.bass.presence).toBeGreaterThan(0.9)

      s.station.setMode('live')
      vi.advanceTimersByTime(500)
      expect(state().snapshot).toMatchObject({ mode: 'live', global: { stale: true } })
      expect(state().history.BTC).toEqual([])
    })

    it('keeps playing across a switch', async () => {
      await s.station.play()
      s.station.setMode('simulation')
      vi.advanceTimersByTime(5_000)
      expect(state().playback).toBe('playing')
      expect(s.engine.advance(32).some((f) => f.events.length > 0)).toBe(true)
    })
  })

  describe('controls', () => {
    it('mutes and solos through the mixer that reaches the engine', () => {
      s.station.toggleMute('bass')
      expect(channelGains(s.engine.mix!).bass).toBe(0)
      s.station.toggleMute('bass')
      s.station.toggleSolo('lead')
      const gains = channelGains(s.engine.mix!)
      expect(gains.lead).toBeGreaterThan(0)
      expect(gains.bass).toBe(0)
      s.station.setChannelVolume('lead', 7)
      expect(state().mix.lead.volume).toBe(1)
    })

    it('clamps the master volume', () => {
      s.station.setMasterVolume(3)
      expect(s.engine.masterVolume).toBe(1)
      s.station.setMasterVolume(-1)
      expect(s.engine.masterVolume).toBe(0)
    })

    it('loads a preset with its key, tempo range and sensitivity', () => {
      s.station.setPreset('ambient')
      expect(s.engine.preset.id).toBe('ambient')
      expect(state().tonality).toEqual({ root: 2, scale: 'lydian' })
      expect(state().sensitivity.stereoTension).toBe(1.3)
      vi.advanceTimersByTime(500)
      expect(s.engine.params.bpm).toBeGreaterThanOrEqual(60)
      expect(s.engine.params.bpm).toBeLessThanOrEqual(85)
      s.station.setTonality({ root: 4, scale: 'dorian' })
      expect(s.engine.tonality).toEqual({ root: 4, scale: 'dorian' })
    })

    it('follows a manual tempo within the preset range and returns to automatic', () => {
      s.station.setManualBpm(300)
      expect(state()).toMatchObject({ bpmAuto: false, manualBpm: 128 })
      vi.advanceTimersByTime(5_000)
      expect(s.engine.params.bpm).toBe(128)
      s.station.setBpmAuto(true)
      expect(state().bpmAuto).toBe(true)
    })

    it('limits sensitivity', () => {
      s.station.setSensitivity('bass', 9)
      expect(state().sensitivity.bass).toBe(2)
    })
  })

  describe('recording', () => {
    it('starts playback, records from the bar line and stores the take on Stop', async () => {
      s.station.setMode('simulation')
      vi.advanceTimersByTime(3_000)
      await s.station.toggleRecording()
      expect(state()).toMatchObject({ playback: 'playing', recording: 'armed' })
      s.engine.advance(33)
      expect(state().recording).toBe('recording')
      expect(s.engine.capturing).toBe(true)
      await s.station.stop()
      expect(state().recording).toBe('idle')
      expect(state().takes).toHaveLength(1)
      expect(s.engine.capturing).toBe(false)
      s.station.removeTake(state().takes[0].id)
      expect(state().takes).toEqual([])
    })

    it('announces a finished take until it is dismissed, deleted or followed by the next one', async () => {
      const record = async () => {
        await s.station.toggleRecording()
        s.engine.advance(32)
        await s.station.toggleRecording()
      }
      await record()
      const first = state().takes[0].id
      expect(state().latestTakeId).toBe(first)
      s.station.dismissLatestTake()
      expect(state().latestTakeId).toBeNull()
      expect(state().takes).toHaveLength(1)

      await record()
      const second = state().takes[0].id
      expect(state().latestTakeId).toBe(second)
      await s.station.toggleRecording()
      expect(state()).toMatchObject({ recording: 'armed', latestTakeId: null })
      await s.station.toggleRecording()

      await record()
      s.station.removeTake(state().takes[0].id)
      // The older takes are not announced again.
      expect(state().latestTakeId).toBeNull()
      expect(state().takes.map((take) => take.id)).toEqual([second, first])
    })

    it('knows which takes would be lost with the page', async () => {
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:take', revokeObjectURL: () => {} }))
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      expect(hasUnsavedTakes(state())).toBe(false)
      await s.station.toggleRecording()
      s.engine.advance(32)
      await s.station.stop()
      expect(hasUnsavedTakes(state())).toBe(true)

      const [take] = state().takes
      s.station.downloadMidi(take)
      await s.station.downloadWav(take)
      expect(hasUnsavedTakes(state())).toBe(false)
      expect(state().savedTakeIds).toEqual([take.id])
      s.station.removeTake(take.id)
      expect(state().savedTakeIds).toEqual([])
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('disarms when audio cannot start', async () => {
      s.engine.failNextPlay = new Error('blocked')
      await s.station.toggleRecording()
      expect(state()).toMatchObject({ recording: 'idle', playback: 'stopped' })
      expect(state().takes).toEqual([])
    })
  })
})
