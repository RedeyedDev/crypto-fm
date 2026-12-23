export interface LabelSpot {
  x: number
  y: number
}

const LABEL_WIDTH = 72
const LABEL_HEIGHT = 18
/** Baseline of the highest label that is still fully visible. */
const TOP_LINE = 16

/**
 * Finds a free spot for a note label at `x`, starting at `y` and moving up line by line.
 * Returns null when everything above is taken: the lit slab then speaks for itself.
 */
export function placeLabel(taken: readonly LabelSpot[], x: number, y: number): LabelSpot | null {
  for (let line = Math.max(TOP_LINE, y); line >= TOP_LINE; line -= LABEL_HEIGHT) {
    const free = taken.every((spot) => Math.abs(spot.x - x) >= LABEL_WIDTH || Math.abs(spot.y - line) >= LABEL_HEIGHT)
    if (free) return { x, y: line }
  }
  return null
}
