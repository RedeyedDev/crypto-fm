import type { PresetId } from '../music/presets'

export interface Sponsor {
  name: string
  /** Opens in a new tab, so the music keeps playing. */
  url: string
  /** One short sentence, shown in the off-air slot. */
  line?: string
  /** File in `public/`, e.g. "sponsors/acme.svg", shown in the off-air slot. Light artwork on a transparent background. */
  logo?: string
  /** First and last day of the booking, e.g. "2027-01-31". Both days count in full, in UTC. Without a day there is no limit. */
  firstDay?: string
  lastDay?: string
}

/** Days are compared as text, which works for the format YYYY-MM-DD. */
export const isRunning = ({ firstDay, lastDay }: Sponsor, today: string): boolean =>
  (!firstDay || firstDay <= today) && (!lastDay || today <= lastDay)

/** Sponsors of one slot whose days overlap take turns. */
export interface SponsorPlan {
  /** One line under the station's name on the genre dial, in both views. */
  stations: Partial<Record<PresetId, Sponsor[]>>
  /** The large slot in Listen while nothing is playing. */
  offAir: Sponsor[]
  /** The name in the bottom bar while music is playing, in both views. */
  onAir: Sponsor[]
}

/** How long one sponsor stays before the next one takes over. */
export const TURN_SECONDS = 20

/** Current sponsors. Slots without one take up no space. */
export const BOOKED: SponsorPlan = {
  stations: {},
  offAir: [],
  onAir: [],
}

const SYNTHS: Sponsor = {
  name: 'Example Synths',
  url: 'https://example.com/',
  line: 'Analog bass machines, built by hand.',
}
const RECORDS: Sponsor = {
  name: 'Sample Records',
  url: 'https://example.com/',
  line: 'Slow music on heavy vinyl.',
}
const HEADPHONES: Sponsor = {
  name: 'Placeholder Audio',
  url: 'https://example.com/',
  line: 'Headphones that stay out of the way.',
}

/** Invented sponsors to judge the slots with: `npm run dev`, then open /?sponsors=demo. */
const DEMO: SponsorPlan = {
  stations: { darkTechno: [SYNTHS], ambient: [RECORDS] },
  offAir: [SYNTHS, RECORDS, HEADPHONES],
  onAir: [HEADPHONES, SYNTHS, RECORDS],
}

const demo = import.meta.env.DEV && new URLSearchParams(window.location.search).get('sponsors') === 'demo'

export const SPONSORS: SponsorPlan = demo ? DEMO : BOOKED
