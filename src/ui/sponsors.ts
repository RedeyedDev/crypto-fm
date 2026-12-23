import type { PresetId } from '../music/presets'

export interface Sponsor {
  name: string
  /** Opens in a new tab, so the music keeps playing. */
  url: string
  /** One short sentence, shown in the off-air slot. */
  line?: string
  /** File in `public/`, e.g. "sponsors/acme.svg". Light artwork on a transparent background. */
  logo?: string
}

export interface SponsorPlan {
  /** One line under the station's name on the genre dial, in both views. */
  stations: Partial<Record<PresetId, Sponsor>>
  /** The large slot in Listen while nothing is playing. */
  offAir: Sponsor | null
}

/** Current sponsors. Slots without one take up no space. */
const BOOKED: SponsorPlan = {
  stations: {},
  offAir: null,
}

/** Invented sponsors to judge the slots with: `npm run dev`, then open /?sponsors=demo. */
const DEMO: SponsorPlan = {
  stations: {
    darkTechno: { name: 'Example Synths', url: 'https://example.com/' },
    ambient: { name: 'Sample Records', url: 'https://example.com/' },
  },
  offAir: {
    name: 'Example Synths',
    url: 'https://example.com/',
    line: 'Analog bass machines, built by hand.',
  },
}

const demo = import.meta.env.DEV && new URLSearchParams(window.location.search).get('sponsors') === 'demo'

export const SPONSORS: SponsorPlan = demo ? DEMO : BOOKED
