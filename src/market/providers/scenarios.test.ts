import { describe, expect, it } from 'vitest'
import { MarketMapper } from '../../music/mapper'
import type { MappingEvent } from '../../music/mapper'
import type { EmotionId } from '../../music/mood/emotions'
import { DEFAULT_MOOD_SETTINGS } from '../../music/mood/engine'
import type { MoodStatus } from '../../music/mood/engine'
import { getPreset } from '../../music/presets'
import { MarketAggregator } from '../normalize/marketAggregator'
import { SCENARIOS, SCENARIO_IDS } from './scenarios'
import type { ScenarioId } from './scenarios'
import { MarketSimulation } from './simulation'

interface Moment {
  second: number
  mood: number
  energy: number
  emotion: EmotionId
  status: MoodStatus
  bpm: number
  surge: number
}

/** The whole way from single trades to musical parameters, without timers or audio. */
function listen(scenario: ScenarioId, seconds = 600, seed = 1) {
  const simulation = new MarketSimulation(seed, scenario)
  const aggregator = new MarketAggregator()
  const preset = getPreset('minimalTechno')
  const mapper = new MarketMapper({
    preset,
    sensitivity: preset.sensitivity,
    bpmAuto: true,
    manualBpm: 124,
    mood: DEFAULT_MOOD_SETTINGS,
  })
  const moments: Moment[] = []
  const events: MappingEvent[] = []
  for (let now = 100; now <= seconds * 1000; now += 100) {
    for (const trade of simulation.step(100, now)) aggregator.addTrade(trade, now)
    if (now % 1000 === 0) for (const book of simulation.books()) aggregator.setBook(book, now)
    if (now % 500 !== 0) continue
    const out = mapper.update(aggregator.tick(now, 'simulation'), 500)
    events.push(...out.events)
    if (now % 1000 !== 0) continue
    const { mood, energy, emotion, status } = out.mood!
    moments.push({ second: now / 1000, mood, energy, emotion, status, bpm: out.params.bpm, surge: out.params.mood!.surge })
  }
  const changes = moments.filter((m, i) => i > 0 && m.emotion !== moments[i - 1].emotion)
  return { moments, events, changes, last: moments[moments.length - 1], at: (second: number) => moments[second - 1] }
}

describe('market scenarios, from trades to emotion', () => {
  it('sinks into Melancholy at low energy in a slow decline', () => {
    const { last, changes } = listen('slowDecline')
    expect(last).toMatchObject({ emotion: 'melancholy', status: 'live' })
    expect(last.energy).toBeLessThan(35)
    expect(changes).toHaveLength(1)
  })

  it('falls into Despair at high energy in a sell-off', () => {
    const { last, changes } = listen('sellOff')
    expect(last.emotion).toBe('despair')
    expect(last.energy).toBeGreaterThan(80)
    expect(changes[0].second).toBeLessThan(90)
  })

  it('stays Neutral in a sideways market', () => {
    const { moments, changes } = listen('sideways')
    expect(changes).toEqual([])
    expect(moments.every((m) => m.emotion === 'neutral')).toBe(true)
  })

  it('rises to Optimism at low energy while buyers accumulate', () => {
    const { last } = listen('accumulation')
    expect(last.emotion).toBe('optimism')
    expect(last.energy).toBeLessThan(35)
  })

  it('rises to Euphoria at high energy in a rally, with a faster tempo than a quiet market', () => {
    const { last } = listen('rally')
    expect(last.emotion).toBe('euphoria')
    expect(last.energy).toBeGreaterThan(80)
    expect(last.bpm).toBeGreaterThan(listen('accumulation').last.bpm + 3)
  })

  it('does not follow short reversals, but lets them through as accents', () => {
    const { moments, changes } = listen('reversals')
    // The very first swing comes before there is anything to compare it with.
    const settled = changes.filter((m) => m.second > 120)
    expect(settled).toEqual([])
    expect(moments[moments.length - 1].emotion).toBe('neutral')
    expect(new Set(moments.slice(120).map((m) => m.surge))).toEqual(new Set([-1, 0, 1]))
  })

  it('is not lifted by displayed bids alone', () => {
    const { moments } = listen('bookOnly')
    expect(moments.every((m) => m.emotion === 'neutral')).toBe(true)
    expect(Math.max(...moments.slice(120).map((m) => m.mood))).toBeLessThan(25)
  })

  it('holds the mood through a lost connection and recovers without a jump', () => {
    const { at, moments, changes, events } = listen('outage')
    expect(at(170)).toMatchObject({ emotion: 'melancholy', status: 'live' })
    expect(at(240)).toMatchObject({ emotion: 'melancholy', status: 'stale' })
    // An asset counts as stale after 30 seconds without a trade.
    expect(at(260).mood).toBe(at(220).mood)
    expect(at(290)).toMatchObject({ emotion: 'melancholy', status: 'live' })
    expect(Math.abs(at(290).mood - at(170).mood)).toBeLessThan(20)
    expect(changes).toHaveLength(1)
    expect(moments.every((m) => Number.isFinite(m.mood) && Number.isFinite(m.energy))).toBe(true)
    const books = events.filter((e) => e.metric.startsWith('order book'))
    expect(books.map((e) => e.value)).toEqual(['unavailable', 'available again'])
  })

  it('ends in the same state for other random seeds', () => {
    const expected: Partial<Record<ScenarioId, EmotionId>> = {
      slowDecline: 'melancholy',
      sellOff: 'despair',
      accumulation: 'optimism',
      rally: 'euphoria',
    }
    for (const [id, emotion] of Object.entries(expected)) {
      for (const seed of [2, 3]) expect(listen(id as ScenarioId, 300, seed).last.emotion).toBe(emotion)
    }
  })

  it('repeats exactly for the same seed', () => {
    const a = listen('free', 240)
    const b = listen('free', 240)
    expect(a.moments).toEqual(b.moments)
    expect(a.events).toEqual(b.events)
  })

  it('explains the changes in the log', () => {
    const mood = listen('sellOff', 120).events.filter((e) => e.target === 'Mood')
    expect(mood[0]).toMatchObject({ source: 'MARKET', direction: 'down', timing: 'next phrase', mode: 'simulation' })
    expect(mood[0].metric).toMatch(/selling pressure/)
    expect(mood[0].effect).toMatch(/^(Melancholy|Despair) · /)
  })

  it('describes every scenario for the listener', () => {
    for (const id of SCENARIO_IDS) expect(SCENARIOS[id].description.length).toBeGreaterThan(20)
  })
})
