import { describe, expect, it } from 'vitest'
import { placeLabel } from './noteLabels'
import type { LabelSpot } from './noteLabels'

describe('placeLabel', () => {
  it('keeps the requested position when it is free', () => {
    expect(placeLabel([], 100, 80)).toEqual({ x: 100, y: 80 })
    expect(placeLabel([{ x: 300, y: 80 }], 100, 80)).toEqual({ x: 100, y: 80 })
  })

  it('moves up when a neighbour is in the way', () => {
    expect(placeLabel([{ x: 110, y: 80 }], 100, 80)).toEqual({ x: 100, y: 62 })
  })

  it('never leaves the canvas at the top', () => {
    expect(placeLabel([], 100, -20)).toEqual({ x: 100, y: 16 })
  })

  it('gives up instead of searching forever when a chord fills the space', () => {
    const taken: LabelSpot[] = []
    const placed = Array.from({ length: 12 }, () => {
      const spot = placeLabel(taken, 100, 40)
      if (spot) taken.push(spot)
      return spot
    })
    expect(placed.filter(Boolean)).toHaveLength(2)
    expect(placed.at(-1)).toBeNull()
  })
})
