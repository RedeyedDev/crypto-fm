import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialState, useStation } from '../store/station'
import { connectListeners } from './listeners'

class FakeEventSource {
  static readonly CLOSED = 2
  static opened: FakeEventSource[] = []
  readonly url: string
  readyState = 1
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(url: string) {
    this.url = url
    FakeEventSource.opened.push(this)
  }
  close() {
    this.readyState = FakeEventSource.CLOSED
  }
  static get last() {
    return FakeEventSource.opened.at(-1)!
  }
}

const listeners = () => useStation.getState().listeners

describe('connectListeners', () => {
  let disconnect: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('EventSource', FakeEventSource)
    FakeEventSource.opened = []
    useStation.setState(initialState(), true)
    disconnect = connectListeners('/listeners')
  })
  afterEach(() => {
    disconnect()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reports playing and stopping, and nothing in between', () => {
    expect(FakeEventSource.last.url).toBe('/listeners?playing=0')
    useStation.setState({ playback: 'playing' })
    useStation.setState({ step: 3 })
    useStation.setState({ playback: 'stopped' })
    expect(FakeEventSource.opened.map((s) => s.url)).toEqual([
      '/listeners?playing=0',
      '/listeners?playing=1',
      '/listeners?playing=0',
    ])
    expect(FakeEventSource.opened.map((s) => s.readyState)).toEqual([2, 2, 1])
  })

  it('stores the count and ignores anything that is not one', () => {
    expect(listeners()).toBeNull()
    FakeEventSource.last.onmessage?.({ data: '12' })
    expect(listeners()).toBe(12)
    FakeEventSource.last.onmessage?.({ data: 'oops' })
    expect(listeners()).toBeNull()
  })

  it('keeps the count through a short interruption and drops it after a long one', () => {
    FakeEventSource.last.onmessage?.({ data: '12' })
    FakeEventSource.last.onerror?.()
    vi.advanceTimersByTime(9_000)
    expect(listeners()).toBe(12)
    FakeEventSource.last.onmessage?.({ data: '11' })
    vi.advanceTimersByTime(9_000)
    expect(listeners()).toBe(11)
    FakeEventSource.last.onerror?.()
    vi.advanceTimersByTime(10_000)
    expect(listeners()).toBeNull()
  })

  it('asks again after being refused', () => {
    FakeEventSource.last.readyState = FakeEventSource.CLOSED
    FakeEventSource.last.onerror?.()
    vi.advanceTimersByTime(29_000)
    expect(FakeEventSource.opened).toHaveLength(1)
    vi.advanceTimersByTime(1_000)
    expect(FakeEventSource.opened).toHaveLength(2)
  })
})
