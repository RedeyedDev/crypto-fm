import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRotation } from './useRotation'

function Slot({ items }: { items: string[] }) {
  const { item, hold } = useRotation(items, 20)
  return (
    <a href="#slot" data-testid="slot" {...hold}>
      {item ?? 'empty'}
    </a>
  )
}

const slot = () => screen.getByTestId('slot')
const wait = (seconds: number) => act(() => vi.advanceTimersByTime(seconds * 1_000))

describe('useRotation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('gives every item its turn and starts over', () => {
    render(<Slot items={['a', 'b', 'c']} />)
    const seen = [slot().textContent]
    for (let i = 0; i < 3; i++) {
      wait(20)
      seen.push(slot().textContent)
    }
    expect(seen).toEqual(['a', 'b', 'c', 'a'])
  })

  it('starts with a random item', () => {
    vi.mocked(Math.random).mockReturnValue(0.99)
    render(<Slot items={['a', 'b', 'c']} />)
    expect(slot()).toHaveTextContent('c')
  })

  it('does not swap the item under the pointer', () => {
    render(<Slot items={['a', 'b']} />)
    wait(19)
    fireEvent.pointerEnter(slot())
    wait(60)
    expect(slot()).toHaveTextContent('a')
    fireEvent.pointerLeave(slot())
    wait(20)
    expect(slot()).toHaveTextContent('b')
  })

  it('waits while the tab is hidden', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    render(<Slot items={['a', 'b']} />)
    wait(60)
    expect(slot()).toHaveTextContent('a')
    hidden.mockReturnValue(false)
    wait(20)
    expect(slot()).toHaveTextContent('b')
  })

  it('copes with one item and with none', () => {
    const { unmount } = render(<Slot items={['a']} />)
    wait(60)
    expect(slot()).toHaveTextContent('a')
    unmount()
    render(<Slot items={[]} />)
    wait(60)
    expect(slot()).toHaveTextContent('empty')
  })
})
