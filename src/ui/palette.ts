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

export const CANVAS_FONT = "500 11px 'Archivo Variable', system-ui, sans-serif"
export const CANVAS_FONT_CONDENSED = "extra-condensed 800 17px 'Archivo Variable', system-ui, sans-serif"
