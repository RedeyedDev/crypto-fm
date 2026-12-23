import { describe, expect, it } from 'vitest'
import { makeSnapshot } from '../test/fixtures'
import type { SnapshotOverride } from '../test/fixtures'
import { MarketMapper, quantizeDirection, quantizeLevel } from './mapper'
import type { MapperSettings } from './mapper'
import { DEFAULT_MOOD_SETTINGS } from './mood/engine'
import { PRESETS, getPreset } from './presets'
import { BPM_ABSOLUTE_MAX, BPM_ABSOLUTE_MIN, BPM_AUTO_SLEW_PER_SEC, clampBpm, clampVelocity, nextBpm } from './safety'
import { INSTRUMENTS, MAPPINGS } from './types'
import type { Sensitivity } from './types'

const TICK = 500

function sensitivity(value: number): Sensitivity {
  return Object.fromEntries(MAPPINGS.map((id) => [id, value])) as Sensitivity
}

function settings(override: Partial<MapperSettings> = {}): MapperSettings {
  return { preset: getPreset('minimalTechno'), sensitivity: sensitivity(1), bpmAuto: true, manualBpm: 124, ...override }
}

/** Feeds the same snapshot repeatedly so smoothing settles. */
function settle(mapper: MarketMapper, override: SnapshotOverride, ticks = 40) {
  let out = mapper.update(makeSnapshot(override), TICK)
  for (let i = 1; i < ticks; i++) out = mapper.update(makeSnapshot(override), TICK)
  return out
}

/** A deterministic but lively market: every metric follows its own sine wave. */
function wavySnapshot(i: number) {
  const wave = (period: number, phase = 0) => Math.sin((i + phase) / period)
  return makeSnapshot({
    time: i * TICK,
    assets: {
      BTC: { norm: { momentum: wave(7), volatility: 0.5 + 0.5 * wave(11) } },
      ETH: { norm: { priceChange: wave(5, 3), volatility: 0.5 + 0.5 * wave(13) } },
      SOL: { norm: { volatility: 0.5 + 0.5 * wave(9), priceChange: wave(6), volume: 0.5 + 0.5 * wave(17) } },
      HYPE: { norm: { activity: 0.5 + 0.5 * wave(8), imbalance: 0.4 * wave(10), volatility: 0.5 + 0.5 * wave(12) } },
      DOGE: { norm: { frequency: 0.5 + 0.5 * wave(4), imbalance: 0.4 * wave(15), volume: 0.5 + 0.5 * wave(19) } },
    },
    global: { volume: 0.5 + 0.5 * wave(14), volatility: 0.5 + 0.5 * wave(16), imbalance: 0.5 * wave(18) },
  })
}

describe('deterministic mapping', () => {
  it('produces identical parameters and events for identical input', () => {
    const a = new MarketMapper(settings())
    const b = new MarketMapper(settings())
    let events = 0
    for (let i = 0; i < 400; i++) {
      const outA = a.update(wavySnapshot(i), TICK)
      const outB = b.update(wavySnapshot(i), TICK)
      expect(outA).toEqual(outB)
      events += outA.events.length
    }
    expect(events).toBeGreaterThan(20)
  })

  it('routes each data source to its musical parameter', () => {
    const calm = settle(new MarketMapper(settings()), {}).params

    const btc = settle(new MarketMapper(settings()), { assets: { BTC: { norm: { momentum: 0.9 } } } }).params
    expect(btc.drives.bass.energy).toBeGreaterThan(calm.drives.bass.energy + 0.5)
    expect(btc.drives.bass.direction).toBe(1)
    expect(btc.drives.lead).toEqual(calm.drives.lead)

    const eth = settle(new MarketMapper(settings()), { assets: { ETH: { norm: { priceChange: -0.9 } } } }).params
    expect(eth.drives.lead.energy).toBeGreaterThan(calm.drives.lead.energy + 0.5)
    expect(eth.drives.lead.direction).toBe(-1)

    const sol = settle(new MarketMapper(settings()), { assets: { SOL: { norm: { volatility: 0.95 } } } }).params
    expect(sol.drives.arp.level).toBe(4)

    const hype = settle(new MarketMapper(settings()), { assets: { HYPE: { norm: { activity: 0.95 } } } }).params
    expect(hype.drives.perc.level).toBeGreaterThan(calm.drives.perc.level)

    const doge = settle(new MarketMapper(settings()), { assets: { DOGE: { norm: { frequency: 0.05 } } } }).params
    expect(doge.drives.hats.level).toBe(0)

    const volume = settle(new MarketMapper(settings()), { global: { volume: 0.9 } }).params
    expect(volume.density).toBeGreaterThan(calm.density + 0.3)

    const volatile = settle(new MarketMapper(settings()), { global: { volatility: 0.9 } }).params
    expect(volatile.filter).toBeGreaterThan(calm.filter + 0.3)
    expect(volatile.bpm).toBeGreaterThan(calm.bpm)

    const buyers = settle(new MarketMapper(settings()), { global: { imbalance: 0.3 } }).params
    const sellers = settle(new MarketMapper(settings()), { global: { imbalance: -0.3 } }).params
    expect(buyers.stereo).toBeGreaterThan(0.3)
    expect(sellers.stereo).toBeLessThan(-0.3)
    expect(buyers.tension).toBeCloseTo(sellers.tension, 10)
    expect(buyers.tensionLevel).toBeGreaterThan(calm.tensionLevel)
  })

  it('lets HYPE buying pressure raise percussion energy', () => {
    const neutral = settle(new MarketMapper(settings()), {}).params
    const buying = settle(new MarketMapper(settings()), { assets: { HYPE: { norm: { imbalance: 0.5 } } } }).params
    expect(buying.drives.perc.energy).toBeGreaterThan(neutral.drives.perc.energy)
    expect(buying.drives.perc.direction).toBe(1)
  })

  it('ignores the market entirely at zero sensitivity and exaggerates it at high sensitivity', () => {
    const wild: SnapshotOverride = {
      assets: { BTC: { norm: { momentum: 0.4 } }, SOL: { norm: { volatility: 0.7 } } },
      global: { volume: 0.7, volatility: 0.7, imbalance: 0.2 },
    }
    const off = settle(new MarketMapper(settings({ sensitivity: sensitivity(0) })), wild).params
    expect(off.density).toBeCloseTo(0.5, 6)
    expect(off.filter).toBeCloseTo(0.5, 6)
    expect(off.stereo).toBeCloseTo(0, 6)
    expect(off.drives.bass.energy).toBeCloseTo(0, 6)
    expect(off.drives.arp.energy).toBeCloseTo(0.5, 6)

    const normal = settle(new MarketMapper(settings()), wild).params
    const high = settle(new MarketMapper(settings({ sensitivity: sensitivity(2) })), wild).params
    expect(high.density).toBeGreaterThan(normal.density)
    expect(high.drives.bass.energy).toBeGreaterThan(normal.drives.bass.energy)
    expect(high.drives.arp.energy).toBeGreaterThan(normal.drives.arp.energy)
    expect(high.density).toBeLessThanOrEqual(1)
  })

  it('moves parameters gradually instead of jumping', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    const before = mapper.update(makeSnapshot({}), TICK).params
    const after = mapper.update(makeSnapshot({ global: { volume: 1, volatility: 1, imbalance: 0.5 } }), TICK).params
    expect(after.density - before.density).toBeGreaterThan(0)
    expect(after.density - before.density).toBeLessThan(0.3)
    expect(after.filter - before.filter).toBeLessThan(0.3)
    expect(Math.abs(after.stereo - before.stereo)).toBeLessThan(0.6)
  })
})

describe('transparency events', () => {
  it('reports the input metric and the resulting musical change', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    const events = []
    for (let i = 0; i < 40; i++) {
      const snapshot = makeSnapshot({
        mode: 'live',
        time: 1_000 + i,
        assets: { BTC: { norm: { momentum: 0.9 }, raw: { momentumBps: 4.2 } } },
      })
      events.push(...mapper.update(snapshot, TICK).events)
    }
    const variation = events.find((e) => e.effect.startsWith('bassline variation'))
    expect(variation).toMatchObject({
      source: 'BTC',
      metric: 'momentum',
      value: '+4.2 bps',
      direction: 'up',
      target: 'Bassline',
      timing: 'next phrase',
      mode: 'live',
    })
    expect(variation?.norm).toBeGreaterThan(0)
    expect(events.some((e) => e.effect === 'bassline contour rising')).toBe(true)
    // Ids are unique and increasing.
    const ids = events.map((e) => e.id)
    expect([...ids].sort((x, y) => x - y)).toEqual(ids)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('reports melody range changes driven by ETH volatility', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, { assets: { ETH: { norm: { volatility: 0.5 } } } })
    const events = settleEvents(mapper, { assets: { ETH: { norm: { volatility: 0.95 }, raw: { volatilityBps: 6 } } } })
    expect(events).toContainEqual(
      expect.objectContaining({
        source: 'ETH',
        metric: 'volatility',
        value: '6.0 bps',
        target: 'Lead',
        effect: 'melody range expanded to 8 scale steps',
      }),
    )
  })

  it('reports market-wide changes with tempo and filter values', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    const events = settleEvents(mapper, { global: { volume: 0.95, volatility: 0.95, imbalance: 0.45 } })
    const targets = events.map((e) => e.target)
    expect(targets).toContain('Rhythmic density')
    expect(targets).toContain('Filter and tempo')
    expect(targets).toContain('Musical tension')
    expect(targets).toContain('Stereo movement')
    const filter = events.filter((e) => e.target === 'Filter and tempo').pop()
    expect(filter?.effect).toMatch(/^filter [\d.]+ kHz · tempo → 12\d\.\d BPM$/)
    expect(events.find((e) => e.target === 'Stereo movement')?.effect).toBe('stereo field leans right (buyers)')
  })

  it('does not flicker when a metric hovers at a level boundary', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, { assets: { SOL: { norm: { volatility: 0.6 } } } })
    let count = 0
    for (let i = 0; i < 200; i++) {
      const volatility = 0.6 + (i % 2 === 0 ? 0.015 : -0.015)
      count += mapper.update(makeSnapshot({ assets: { SOL: { norm: { volatility } } } }), TICK).events.length
    }
    expect(count).toBe(0)
  })

  it('holds a pattern choice for a few seconds even when the market whipsaws', () => {
    const mapper = new MarketMapper(settings({ sensitivity: sensitivity(2) }))
    settle(mapper, {})
    const times: number[] = []
    // One minute of a metric swinging between its extremes every four seconds.
    for (let i = 0; i < 120; i++) {
      const volatility = Math.floor(i / 8) % 2 === 0 ? 1 : 0
      const { events } = mapper.update(makeSnapshot({ assets: { SOL: { norm: { volatility } } } }), TICK)
      if (events.length > 0) times.push(i * TICK)
    }
    expect(times.length).toBeGreaterThan(2)
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(6_000)
  })

  it('emits nothing on the very first snapshot', () => {
    const mapper = new MarketMapper(settings())
    expect(mapper.update(makeSnapshot({ global: { volume: 1 } }), TICK).events).toEqual([])
  })

  function settleEvents(mapper: MarketMapper, override: SnapshotOverride) {
    const events = []
    for (let i = 0; i < 40; i++) events.push(...mapper.update(makeSnapshot(override), TICK).events)
    return events
  }
})

describe('stale sources', () => {
  it('fades an instrument out, holds its pattern choices and logs the outage', () => {
    const mapper = new MarketMapper(settings())
    const fresh = settle(mapper, { assets: { BTC: { norm: { momentum: 0.9 } } } }).params
    expect(fresh.drives.bass.presence).toBeCloseTo(1, 3)

    const events = []
    let params = fresh
    for (let i = 0; i < 40; i++) {
      const out = mapper.update(makeSnapshot({ assets: { BTC: { stale: true, norm: { momentum: 0 } } } }), TICK)
      events.push(...out.events)
      params = out.params
    }
    expect(params.drives.bass.presence).toBeLessThan(0.01)
    expect(params.drives.bass.level).toBe(fresh.drives.bass.level)
    expect(params.drives.lead.presence).toBeCloseTo(1, 3)
    expect(events).toEqual([
      expect.objectContaining({ source: 'BTC', target: 'Bassline', value: 'no fresh trades', direction: 'down' }),
    ])

    const back = mapper.update(makeSnapshot({}), TICK)
    expect(back.events).toContainEqual(expect.objectContaining({ source: 'BTC', value: 'trades arriving' }))
  })

  it('silences the market-driven channel when the whole market is stale', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    const out = settle(mapper, { global: { stale: true } })
    expect(out.params.drives.atmos.presence).toBeLessThan(0.01)
  })
})

describe('BPM safety limits', () => {
  it('keeps the tempo inside every preset range, whatever the market does', () => {
    for (const preset of PRESETS) {
      const mapper = new MarketMapper(settings({ preset, sensitivity: sensitivity(2) }))
      for (let i = 0; i < 300; i++) {
        const extreme = i % 40 < 20 ? 1 : 0
        const { params } = mapper.update(makeSnapshot({ global: { volatility: extreme, volume: extreme } }), TICK)
        expect(params.bpm).toBeGreaterThanOrEqual(preset.bpmRange[0])
        expect(params.bpm).toBeLessThanOrEqual(preset.bpmRange[1])
      }
    }
  })

  it('never changes tempo faster than the slew limit', () => {
    const mapper = new MarketMapper(settings({ preset: getPreset('ambient') }))
    let previous = settle(mapper, { global: { volatility: 0 } }).params.bpm
    expect(previous).toBeCloseTo(60, 1)
    const maxStep = (BPM_AUTO_SLEW_PER_SEC * TICK) / 1000
    for (let i = 0; i < 100; i++) {
      const { params } = mapper.update(makeSnapshot({ global: { volatility: 1 } }), TICK)
      expect(Math.abs(params.bpm - previous)).toBeLessThanOrEqual(maxStep + 1e-9)
      previous = params.bpm
    }
    expect(previous).toBeGreaterThan(80)
  })

  it('survives corrupt input without producing NaN', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    const bad = makeSnapshot({})
    bad.global.norm.volatility = NaN
    const { params } = mapper.update(bad, TICK)
    expect(Number.isFinite(params.bpm)).toBe(true)
    expect(params.bpm).toBeGreaterThanOrEqual(120)
    expect(params.bpm).toBeLessThanOrEqual(128)
  })

  it('follows a manual tempo, clamped to the preset range', () => {
    const mapper = new MarketMapper(settings({ bpmAuto: false, manualBpm: 500 }))
    expect(settle(mapper, { global: { volatility: 0 } }).params.bpm).toBe(128)
    mapper.setTempo(false, 121)
    expect(settle(mapper, { global: { volatility: 1 } }).params.bpm).toBe(121)
  })

  it('jumps to the new range when the preset changes', () => {
    const mapper = new MarketMapper(settings())
    settle(mapper, {})
    mapper.setPreset(getPreset('ambient'))
    const { params } = mapper.update(makeSnapshot({}), TICK)
    expect(params.bpm).toBeGreaterThanOrEqual(60)
    expect(params.bpm).toBeLessThanOrEqual(85)
  })

  it('clamps to absolute limits even if a preset range is nonsense', () => {
    expect(clampBpm(999, [10, 999])).toBe(BPM_ABSOLUTE_MAX)
    expect(clampBpm(-5, [10, 999])).toBe(BPM_ABSOLUTE_MIN)
    expect(clampBpm(NaN, [120, 128])).toBe(120)
    expect(clampBpm(Infinity, [120, 128])).toBe(120)
    expect(clampBpm(125, [128, 120])).toBe(125)
    expect(nextBpm(120, 128, [120, 128], 1000, 1)).toBe(121)
    expect(nextBpm(120, 128, [120, 128], 1000, -3)).toBe(120)
  })

  it('clamps velocities', () => {
    expect(clampVelocity(1.7)).toBe(1)
    expect(clampVelocity(-0.2)).toBe(0)
    expect(clampVelocity(NaN)).toBe(0)
    expect(clampVelocity(0.42)).toBe(0.42)
  })
})

describe('quantizers', () => {
  it('quantizes levels with hysteresis', () => {
    expect(quantizeLevel(0.5, 2, 5)).toBe(2)
    expect(quantizeLevel(0.62, 2, 5)).toBe(2) // inside the hysteresis band
    expect(quantizeLevel(0.65, 2, 5)).toBe(3)
    expect(quantizeLevel(0.58, 3, 5)).toBe(3) // does not fall straight back
    expect(quantizeLevel(0.55, 3, 5)).toBe(2)
    expect(quantizeLevel(1, 0, 5)).toBe(4)
    expect(quantizeLevel(0, 4, 5)).toBe(0)
    expect(quantizeLevel(5, 9, 5)).toBe(4)
  })

  it('quantizes direction with hysteresis', () => {
    expect(quantizeDirection(0.1, 0)).toBe(0)
    expect(quantizeDirection(0.25, 0)).toBe(1)
    expect(quantizeDirection(0.1, 1)).toBe(1)
    expect(quantizeDirection(0.05, 1)).toBe(0)
    expect(quantizeDirection(-0.3, 1)).toBe(-1)
    expect(quantizeDirection(-0.1, -1)).toBe(-1)
    expect(quantizeDirection(0.3, -1)).toBe(1)
  })

  it('covers every instrument in the drive table', () => {
    const { params } = new MarketMapper(settings()).update(makeSnapshot({}), TICK)
    expect(Object.keys(params.drives).sort()).toEqual([...INSTRUMENTS].sort())
  })
})

describe('mood and energy in the mapping', () => {
  const on = (override: Partial<MapperSettings> = {}) => new MarketMapper(settings({ mood: DEFAULT_MOOD_SETTINGS, ...override }))
  const collect = (mapper: MarketMapper, override: SnapshotOverride, ticks = 60) =>
    Array.from({ length: ticks }, () => mapper.update(makeSnapshot(override), TICK).events).flat()

  it('stays out of the way while it is off', () => {
    const off = new MarketMapper(settings({ mood: { ...DEFAULT_MOOD_SETTINGS, enabled: false } }))
    const without = new MarketMapper(settings())
    for (let i = 0; i < 60; i++) {
      const out = off.update(wavySnapshot(i), TICK)
      expect(out.mood).toBeNull()
      expect(out.params.mood).toBeNull()
      expect(out).toEqual(without.update(wavySnapshot(i), TICK))
    }
  })

  it('lets energy drive tempo, density and how busy the parts are, whatever the mood', () => {
    const at = (mood: number, energy: number) => settle(on(), { sentiment: { mood, energy } }, 400).params
    for (const mood of [-80, 80]) {
      const quiet = at(mood, 10)
      const wild = at(mood, 95)
      expect(wild.bpm).toBeGreaterThan(quiet.bpm + 4)
      expect(wild.density).toBeGreaterThan(quiet.density + 0.3)
      for (const id of ['perc', 'hats', 'arp'] as const) expect(wild.drives[id].level).toBeGreaterThan(quiet.drives[id].level)
      expect(wild.mood?.emotion).toBe(quiet.mood?.emotion)
    }
  })

  it('lets the mood pull at melody and filter, while every coin keeps its instrument', () => {
    const at = (mood: number, momentum: number) =>
      settle(on(), { sentiment: { mood }, assets: { BTC: { norm: { momentum } } } }).params
    expect(at(-80, 0).drives.bass.bias).toBeLessThan(at(80, 0).drives.bass.bias)
    expect(at(-80, 0).filter).toBeLessThan(at(80, 0).filter - 0.3)
    expect(at(0, 0.9).drives.bass.bias).toBeGreaterThan(at(0, -0.9).drives.bass.bias + 0.5)
    expect(at(0, 0.9).drives.lead).toEqual(at(0, -0.9).drives.lead)
  })

  it('announces a new mood, names the mode and says when it will be heard', () => {
    const mapper = on()
    settle(mapper, { mode: 'live' })
    const event = collect(mapper, { mode: 'live', sentiment: { mood: -45, energy: 50 } }).find((e) => e.target === 'Mood')
    expect(event).toMatchObject({
      source: 'MARKET',
      metric: 'sustained selling pressure',
      value: expect.stringMatching(/^−4\d$/),
      direction: 'down',
      timing: 'next phrase',
      mode: 'live',
    })
    expect(event?.effect).toMatch(/^Melancholy · Minor · chords /)
    const back = collect(mapper, { mode: 'live', sentiment: { mood: 0 } }, 200).find((e) => e.target === 'Mood')
    expect(back).toMatchObject({ metric: 'selling pressure faded', direction: 'up' })
  })

  it('credits energy for the rhythm and the coin for what only the coin did', () => {
    const energetic = on()
    settle(energetic, { sentiment: { energy: 30 } })
    const events = collect(energetic, { sentiment: { energy: 98 } })
    expect(events.find((e) => e.target === 'Rhythm')?.effect).toMatch(/^more intensity \d\/5 · tempo → [\d.]+ BPM$/)
    const percussion = events.filter((e) => e.target === 'Percussion')
    expect(percussion.length).toBeGreaterThan(0)
    expect(percussion.every((e) => e.source === 'MARKET' && e.metric === 'energy')).toBe(true)

    const single = on()
    settle(single, {})
    const own = collect(single, { assets: { HYPE: { norm: { activity: 1 } } } }).filter((e) => e.target === 'Percussion')
    expect(own.length).toBeGreaterThan(0)
    expect(own.every((e) => e.source === 'HYPE')).toBe(true)
  })

  it('describes what the music really does: hi-hats stay closed in a dark market', () => {
    const louder: SnapshotOverride = { assets: { DOGE: { norm: { volume: 1 } }, HYPE: { norm: { volatility: 1 } } } }
    const quiet: SnapshotOverride = { assets: { DOGE: { norm: { volume: 0 } }, HYPE: { norm: { volatility: 0 } } } }
    const effects = (mood: number) => {
      const mapper = on()
      settle(mapper, { ...quiet, sentiment: { mood } })
      return collect(mapper, { ...louder, sentiment: { mood } }).map((e) => e.effect)
    }
    expect(effects(40)).toContain('open hi-hats in')
    expect(effects(-40)).not.toContain('open hi-hats in')
    expect(effects(-40)).toContain('accents stronger')
    expect(effects(-40)).toContain('fills every phrase')
  })

  it('reports order books that drop out, once, and their return', () => {
    const mapper = on()
    const books = (book: 'live' | 'unavailable' | 'syncing') =>
      collect(mapper, { sentiment: { book } }, 10).filter((e) => e.metric.startsWith('order book'))
    expect(books('syncing')).toEqual([])
    expect(books('live')).toEqual([])
    expect(books('unavailable').map((e) => [e.value, e.effect])).toEqual([['unavailable', 'falls back to trades and momentum']])
    expect(books('syncing')).toEqual([])
    expect(books('live').map((e) => e.value)).toEqual(['available again'])
  })

  it('never lets a mood set by hand reach live data', () => {
    const mood = { ...DEFAULT_MOOD_SETTINGS, override: { mood: 90, energy: 100 } }
    const live = settle(on({ mood }), { mode: 'live' })
    expect(live.mood).toMatchObject({ status: 'live', emotion: 'neutral', mood: 0 })
    const simulated = settle(on({ mood }), { mode: 'simulation' })
    expect(simulated.mood).toMatchObject({ status: 'override', emotion: 'euphoria' })
  })

  it('keeps tempo, density and filter inside their limits in every state', () => {
    for (const preset of PRESETS) {
      for (const mood of [-100, 0, 100]) {
        for (const energy of [0, 100]) {
          const { params } = settle(on({ preset, sensitivity: sensitivity(2) }), { sentiment: { mood, energy } }, 200)
          expect(params.bpm).toBeGreaterThanOrEqual(preset.bpmRange[0])
          expect(params.bpm).toBeLessThanOrEqual(preset.bpmRange[1])
          for (const value of [params.density, params.filter]) {
            expect(value).toBeGreaterThanOrEqual(0)
            expect(value).toBeLessThanOrEqual(1)
          }
        }
      }
    }
  })
})
