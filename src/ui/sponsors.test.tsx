import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOOKED, isRunning } from './sponsors'
import type { Sponsor } from './sponsors'
import { useSponsorTurn } from './useSponsorTurn'

const sponsor = (name: string, firstDay?: string, lastDay?: string): Sponsor => ({
  name,
  url: 'https://example.com/',
  firstDay,
  lastDay,
})

describe('booked sponsors', () => {
  const all = [...Object.values(BOOKED.stations).flat(), ...BOOKED.offAir, ...BOOKED.onAir]

  it('have days that exist, in the right order', () => {
    const exists = (day: string) => {
      const time = Date.parse(`${day}T00:00:00Z`)
      return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day) && day.length === 10
    }
    const wrong = all.filter(
      ({ firstDay, lastDay }) =>
        [firstDay, lastDay].some((day) => day !== undefined && !exists(day)) ||
        (firstDay && lastDay && firstDay > lastDay),
    )
    expect(wrong).toEqual([])
  })

  it('have their pictures in public/', () => {
    const files = Object.keys(import.meta.glob('/public/**')).map((path) => path.replace('/public/', ''))
    const pictures = all.flatMap(({ logo, banner }) => [logo, banner]).filter((file) => file !== undefined)
    expect(pictures.filter((file) => !files.includes(file))).toEqual([])
  })
})

describe('isRunning', () => {
  it('includes the first and the last day', () => {
    const january = sponsor('A', '2027-01-01', '2027-01-31')
    const days = ['2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01']
    expect(days.map((day) => isRunning(january, day))).toEqual([false, true, true, false])
  })

  it('has no limit where no day is given', () => {
    expect(isRunning(sponsor('A'), '2027-01-01')).toBe(true)
    expect(isRunning(sponsor('A', '2027-01-01'), '2030-01-01')).toBe(true)
    expect(isRunning(sponsor('A', undefined, '2027-01-31'), '2026-01-01')).toBe(true)
  })
})

describe('useSponsorTurn', () => {
  function Slot({ booked }: { booked?: Sponsor[] }) {
    return <p data-testid="slot">{useSponsorTurn(booked).sponsor?.name ?? 'empty'}</p>
  }
  const slot = () => screen.getByTestId('slot')

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime('2027-01-31T23:58:30Z')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('hands the slot over at midnight in a page that stays open', () => {
    render(<Slot booked={[sponsor('January', '2027-01-01', '2027-01-31'), sponsor('February', '2027-02-01')]} />)
    expect(slot()).toHaveTextContent('January')
    act(() => vi.advanceTimersByTime(120_000))
    expect(slot()).toHaveTextContent('February')
  })

  it('keeps the slot filled when one of several bookings ends', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    render(<Slot booked={[sponsor('Stays'), sponsor('Ends', undefined, '2027-01-31')]} />)
    expect(slot()).toHaveTextContent('Ends')
    act(() => vi.advanceTimersByTime(600_000))
    expect(slot()).toHaveTextContent('Stays')
  })

  it('leaves the slot empty after the only booking and without any', () => {
    const { unmount } = render(<Slot booked={[sponsor('January', undefined, '2027-01-31')]} />)
    act(() => vi.advanceTimersByTime(120_000))
    expect(slot()).toHaveTextContent('empty')
    unmount()
    render(<Slot />)
    expect(slot()).toHaveTextContent('empty')
  })
})
