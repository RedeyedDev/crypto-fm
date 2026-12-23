import type { MarketMode } from '../market/types'

/** Canvas drawing cannot read CSS variables cheaply, so the theme colours are repeated here. */
export const COLORS = {
  ink: '#090909',
  panel: '#10100f',
  line: '#2c2c29',
  rest: '#3d3d39',
  dim: '#9a9991',
  text: '#f6f5ee',
  acid: '#c4ff00',
  warn: '#ffb224',
} as const

/** Market data is lime when it is real and amber when it is generated. */
export const marketColor = (mode: MarketMode): string => (mode === 'simulation' ? COLORS.warn : COLORS.acid)

/**
 * The mood has a scale of its own, violet for selling and mint for buying with grey in
 * between, so it is never mistaken for live (lime), simulated (amber) or recording (red).
 * Checked for colour-blind readers against the background.
 */
const MOOD_DARK = '#8f7dff'
const MOOD_BRIGHT = '#34b886'

export function moodColor(mood: number): string {
  const pole = mood < 0 ? MOOD_DARK : MOOD_BRIGHT
  return mixColors(COLORS.dim, pole, Math.min(1, Math.abs(mood) / 60))
}

export function mixColors(from: string, to: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const rgb = [0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t))
  return `rgb(${rgb.join(' ')})`
}

export const CANVAS_FONT = "500 11px 'Archivo Variable', system-ui, sans-serif"
export const CANVAS_FONT_CONDENSED = "extra-condensed 800 17px 'Archivo Variable', system-ui, sans-serif"
