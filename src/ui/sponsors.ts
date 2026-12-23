import type { PresetId } from '../music/presets'

export interface Sponsor {
  name: string
  /** Opens in a new tab, so the music keeps playing. */
  url: string
  /** One short sentence, shown in the off-air slot. */
  line?: string
  /** File in `public/`, e.g. "sponsors/acme.svg", shown in the off-air slot. Light artwork on a transparent background. */
  logo?: string
}

export interface SponsorPlan {
  /** One line under the station's name on the genre dial, in both views. */
  stations: Partial<Record<PresetId, Sponsor>>
  /** The large slot in Listen while nothing is playing. Several sponsors take turns. */
  offAir: Sponsor[]
  /** The name in the bottom bar while music is playing, in both views. Several sponsors take turns. */
  onAir: Sponsor[]
}

/** How long one sponsor stays before the next one takes over. */
export const TURN_SECONDS = 20

/** Current sponsors. Slots without one take up no space. */
const BOOKED: SponsorPlan = {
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
  stations: { darkTechno: SYNTHS, ambient: RECORDS },
  offAir: [SYNTHS, RECORDS, HEADPHONES],
  onAir: [HEADPHONES, SYNTHS, RECORDS],
}

const demo = import.meta.env.DEV && new URLSearchParams(window.location.search).get('sponsors') === 'demo'

export const SPONSORS: SponsorPlan = demo ? DEMO : BOOKED
