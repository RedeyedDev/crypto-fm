/** Canvas drawing cannot read CSS variables cheaply, so the theme colours are repeated here. */
export const COLORS = {
  panel: '#0d0f12',
  line: '#262a31',
  dim: '#9096a1',
  text: '#e8eaed',
  acid: '#b6ff1a',
  violet: '#9d5cff',
  violetSoft: '#bf9bff',
} as const

export const CANVAS_FONT = "10px 'Martian Mono Variable', ui-monospace, monospace"
