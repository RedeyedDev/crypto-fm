import type { ReactNode } from 'react'
import { formatMood } from '../lib/format'
import { SCENARIOS, SCENARIO_IDS } from '../market/providers/scenarios'
import { SENTIMENT_WINDOWS } from '../market/sentiment/types'
import type { AssetSentiment, BookState, SentimentReading, SentimentWindow } from '../market/sentiment/types'
import { ASSETS } from '../market/types'
import { describeProgression } from '../music/derive'
import { EMOTION_LABELS } from '../music/mood/emotions'
import { tonalityLabel } from '../music/theory'
import { SENSITIVITY_MAX, SENSITIVITY_MIN } from '../music/types'
import { useStation } from '../store/station'
import { Fader, Select, Toggle } from './controls'
import { MoodHistory } from './MoodHistory'
import { MoodScale } from './MoodMeter'
import { useStationController } from './stationContext'
import { useHeardMood } from './useMood'

const WINDOW_LABELS: Record<SentimentWindow, { name: string; role: string }> = {
  fast: { name: '30 s', role: 'Accents' },
  medium: { name: '5 min', role: 'Mood' },
  slow: { name: '15 min', role: 'Harmony' },
}

const SCENARIO_OPTIONS = SCENARIO_IDS.map((value) => ({ value, label: SCENARIOS[value].label }))

/** The Mood Engine: what the market feels like, how that was measured, and what the music does with it. */
export function MoodPanel() {
  const simulation = useStation((s) => s.mode === 'simulation')
  return (
    <section aria-label="Market mood" className="border-b border-line">
      {simulation && <Audition />}
      <div className="grid md:grid-cols-2 rack:grid-cols-[22rem_minmax(0,1fr)_minmax(0,1fr)]">
        <State />
        <Column title="Time frames">
          <Windows />
          <h3 className="mt-5 mb-2 text-dim">Last 15 minutes</h3>
          <MoodHistory className="h-40 w-full" />
        </Column>
        <Column title="Coins" className="md:max-rack:col-span-2">
          <Coins />
        </Column>
      </div>
    </section>
  )
}

function Column({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <div className={`min-w-0 border-line px-4 py-4 max-md:border-t md:border-l md:max-rack:nth-3:border-t md:max-rack:nth-3:border-l-0 rack:px-6 ${className ?? ''}`}>
      <h2 className="cond mb-3 text-3xl">{title}</h2>
      {children}
    </div>
  )
}

function State() {
  const station = useStationController()
  const settings = useStation((s) => s.mood)
  const harmony = useStation((s) => s.pattern?.harmony ?? null)
  const mood = useHeardMood()
  return (
    <div className="flex min-w-0 flex-col gap-4 px-4 py-4 rack:px-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="cond text-3xl">Market mood</h2>
        <Toggle
          pressed={settings.enabled}
          label="Mood Engine"
          on="border-market text-market"
          className="h-9 px-3 font-semibold"
          onClick={() => station.setMood({ enabled: !settings.enabled })}
        >
          {settings.enabled ? 'On' : 'Off'}
        </Toggle>
      </div>
      {mood ? (
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <p className="cond text-5xl" data-testid="mood-state">
              {EMOTION_LABELS[mood.emotion]}
            </p>
            <p className="fig text-right">
              <span data-testid="mood-score">{formatMood(mood.mood)}</span>
              <span className="block text-xs text-dim">energy {Math.round(mood.energy)}</span>
            </p>
          </div>
          <MoodScale mood={mood.mood} className="mt-2" />
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            <dt className="text-dim">Mode</dt>
            <dd data-testid="mood-mode">{tonalityLabel(mood.tonality).replace('#', '♯')}</dd>
            {harmony && (
              <>
                <dt className="text-dim">Chords</dt>
                <dd>{describeProgression(harmony.bars.map((bar) => bar.degree))}</dd>
              </>
            )}
            <dt className="text-dim">Next</dt>
            <dd data-testid="mood-next">
              {mood.next
                ? mood.next.decided
                  ? `${EMOTION_LABELS[mood.next.emotion]}, from the next phrase`
                  : `${EMOTION_LABELS[mood.next.emotion]}, if the market confirms it`
                : 'No change in sight'}
            </dd>
            <dt className="text-dim">Source</dt>
            <dd className={mood.status === 'live' ? '' : 'text-warn'}>{STATUS[mood.status]}</dd>
          </dl>
        </div>
      ) : (
        <p className="text-dim">
          {settings.enabled ? 'Waiting for the first market data.' : 'Off. Every instrument only follows its own coin.'}
        </p>
      )}
      <div className="mt-auto grid grid-cols-[auto_minmax(0,1fr)_2.25rem] items-center gap-x-3">
        <Sensitivity
          label="Mood"
          value={settings.moodSensitivity}
          disabled={!settings.enabled}
          onChange={(moodSensitivity) => station.setMood({ moodSensitivity })}
        />
        <Sensitivity
          label="Energy"
          value={settings.energySensitivity}
          disabled={!settings.enabled}
          onChange={(energySensitivity) => station.setMood({ energySensitivity })}
        />
      </div>
    </div>
  )
}

const STATUS = {
  live: 'Following the market',
  warming: 'Collecting data',
  stale: 'No fresh trades, mood is held',
  override: 'Set by hand, not market data',
} as const

function Sensitivity(props: { label: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  const { label, value, disabled, onChange } = props
  const text = value === 0 ? 'off' : `×${value.toFixed(1)}`
  return (
    <>
      <span className="text-dim">{label} sensitivity</span>
      <Fader
        label={`${label} sensitivity`}
        value={value}
        min={SENSITIVITY_MIN}
        max={SENSITIVITY_MAX}
        step={0.1}
        valueText={text}
        tone={disabled ? 'var(--color-dim)' : 'var(--color-market)'}
        onChange={onChange}
      />
      <span className="fig text-right">{text}</span>
    </>
  )
}

const HEAD = 'pb-1.5 text-left text-xs font-normal text-dim'
const NUMBER = 'fig w-12 py-1.5 pl-3 text-right'

function Reading({ reading, off = false }: { reading: SentimentReading | undefined; off?: boolean }) {
  return (
    <>
      <td className="w-full py-1.5">
        <MoodScale mood={off || !reading ? 0 : reading.mood} className={off ? 'opacity-30' : ''} />
      </td>
      <td className={NUMBER}>{off || !reading ? '—' : formatMood(reading.mood)}</td>
      <td className={NUMBER}>{off || !reading ? '—' : Math.round(reading.energy)}</td>
    </>
  )
}

function Windows() {
  const sentiment = useStation((s) => s.snapshot?.sentiment ?? null)
  const silent = !sentiment || sentiment.coverage === 0
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th scope="col" className={HEAD}>Window</th>
          <th scope="col" className={HEAD}>Selling to buying</th>
          <th scope="col" className={`${HEAD} pl-3 text-right`}>Mood</th>
          <th scope="col" className={`${HEAD} pl-3 text-right`}>Energy</th>
        </tr>
      </thead>
      <tbody>
        {SENTIMENT_WINDOWS.map((id) => (
          <tr key={id} className="border-t border-line" data-testid={`window-${id}`}>
            <th scope="row" className="pr-4 text-left font-normal whitespace-nowrap">
              {WINDOW_LABELS[id].name} <span className="text-dim">{WINDOW_LABELS[id].role}</span>
            </th>
            <Reading reading={sentiment?.windows[id]} off={silent} />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Coins() {
  const sentiment = useStation((s) => s.snapshot?.sentiment ?? null)
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th scope="col" className={HEAD}>Coin</th>
          <th scope="col" className={HEAD}>Selling to buying, 5 min</th>
          <th scope="col" className={`${HEAD} pl-3 text-right`}>Mood</th>
          <th scope="col" className={`${HEAD} pl-3 text-right`}>Energy</th>
          <th scope="col" className={`${HEAD} pl-4`}>Based on</th>
        </tr>
      </thead>
      <tbody>
        {ASSETS.map((id) => {
          const asset = sentiment?.assets[id]
          return (
            <tr key={id} className="border-t border-line" data-testid={`mood-${id}`}>
              <th scope="row" className="cond pr-4 text-left text-xl">{id}</th>
              <Reading reading={asset?.windows.medium} off={!asset?.available} />
              <td className={`py-1.5 pl-4 text-xs whitespace-nowrap ${asset?.available ? 'text-dim' : 'text-warn'}`}>
                {describeSources(asset)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

const BOOKS: Record<BookState, string> = {
  live: 'Trades, book',
  syncing: 'Trades, book syncing',
  stale: 'Trades, book stale',
  unavailable: 'Trades, no book',
  none: 'Trades',
}

const describeSources = (asset: AssetSentiment | undefined): string => (asset?.available ? BOOKS[asset.book] : 'No trades')

/** Simulation only: situations to listen to, and the mood by hand. */
function Audition() {
  const station = useStationController()
  const scenario = useStation((s) => s.scenario)
  const { enabled, override } = useStation((s) => s.mood)
  const report = useStation((s) => s.moodReport)
  const mood = override?.mood ?? Math.round(report?.mood ?? 0)
  const energy = override?.energy ?? Math.round(report?.energy ?? 50)
  return (
    <div
      role="group"
      aria-label="Audition"
      className="grid items-center gap-x-8 gap-y-3 border-b border-line px-4 py-3 md:grid-cols-2 rack:grid-cols-[22rem_minmax(0,1fr)] rack:px-6"
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
        <span className="text-warn">Simulated market</span>
        <Select
          label="Simulated market"
          value={scenario}
          options={SCENARIO_OPTIONS}
          onChange={(id) => station.setScenario(id)}
        />
      </div>
      {override ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Hand label="Mood" value={mood} min={-100} max={100} text={formatMood(mood)} onChange={(v) => station.setMoodOverride({ mood: v, energy })} />
          <Hand label="Energy" value={energy} min={0} max={100} text={String(energy)} onChange={(v) => station.setMoodOverride({ mood, energy: v })} />
          <Toggle
            pressed
            label="Set mood by hand"
            on="border-warn bg-warn text-ink"
            className="h-9 px-3 font-semibold whitespace-nowrap"
            onClick={() => station.setMoodOverride(null)}
          >
            Set by hand
          </Toggle>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="min-w-0 flex-1 basis-60 text-dim">
            {SCENARIOS[scenario].description}
            {scenario !== 'free' && ' The mood takes about a minute to form.'}
          </p>
          {enabled && (
            <Toggle
              pressed={false}
              label="Set mood by hand"
              className="h-9 px-3 font-semibold whitespace-nowrap"
              onClick={() => station.setMoodOverride({ mood, energy })}
            >
              Set by hand
            </Toggle>
          )}
        </div>
      )}
    </div>
  )
}

function Hand(props: { label: string; value: number; min: number; max: number; text: string; onChange: (value: number) => void }) {
  const { label, value, min, max, text, onChange } = props
  return (
    <div className="flex min-w-48 flex-1 items-center gap-3">
      <span className="text-dim">{label}</span>
      <Fader
        label={`${label} by hand`}
        value={value}
        min={min}
        max={max}
        step={1}
        valueText={text}
        tone="var(--color-warn)"
        onChange={onChange}
      />
      <span className="fig w-9 shrink-0 text-right">{text}</span>
    </div>
  )
}
