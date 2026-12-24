import type { PresetId } from '../music/presets'

export interface Sponsor {
  name: string
  /** Opens in a new tab, so the music keeps playing. */
  url: string
  /** One short sentence, shown in the off-air slot. */
  line?: string
  /** File in `public/`, e.g. "sponsors/acme.svg", shown in the off-air slot. Light artwork on a transparent background. */
  logo?: string
  /**
   * File in `public/` with a finished picture, 1200 × 628 px, e.g. "sponsors/acme.jpg". Fills the off-air slot in place
   * of name, line and logo, which are then only read out by screen readers.
   */
  banner?: string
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

const SOVARIOUS: Sponsor = {
  name: 'SoVarious',
  url: 'https://sovarious.com/',
  line: 'Software, in all its forms. Excellence, in every one.',
  banner: 'sponsors/sovarious-banner-1200x628.jpg',
}

/** Current sponsors. Slots without one take up no space. */
export const BOOKED: SponsorPlan = {
  stations: {},
  offAir: [SOVARIOUS],
  onAir: [SOVARIOUS],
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

const BANNER: Sponsor = {
  name: 'Mockup Coffee',
  url: 'https://example.com/',
  line: 'A picture of 1200 × 628 pixels.',
  // Plain text without function calls, or the production build would keep it. "%23" stands for "#".
  banner:
    'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="628" font-family="sans-serif" font-weight="700">' +
    '<rect width="1200" height="628" fill="%232b4bff"/><circle cx="960" cy="314" r="190" fill="%23ffd9c2"/>' +
    '<text x="70" y="300" font-size="110" fill="white">Mockup</text><text x="70" y="420" font-size="110" fill="white">Coffee</text>' +
    '<text x="70" y="540" font-size="44" fill="white">1200 × 628</text></svg>',
}

/** Invented sponsors to judge the slots with: `npm run dev`, then open /?sponsors=demo. */
const DEMO: SponsorPlan = {
  stations: { darkTechno: [SYNTHS], ambient: [RECORDS] },
  offAir: [SYNTHS, BANNER, RECORDS, HEADPHONES],
  onAir: [HEADPHONES, SYNTHS, RECORDS],
}

const EMPTY: SponsorPlan = { stations: {}, offAir: [], onAir: [] }

/** In development, ?sponsors=demo shows every slot filled and ?sponsors=none shows every slot empty. */
const preview = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('sponsors') : null

export const SPONSORS: SponsorPlan = preview === 'demo' ? DEMO : preview === 'none' ? EMPTY : BOOKED
