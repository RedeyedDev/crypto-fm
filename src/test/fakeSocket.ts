import type { WebSocketLike } from '../market/providers/reconnectingSocket'

/** A WebSocket the test drives by hand. */
export class FakeSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly sent: string[] = []
  closed = false
  readonly url: string

  constructor(url: string) {
    this.url = url
  }
  send(data: string): void {
    this.sent.push(data)
  }
  close(): void {
    this.closed = true
  }
  open(): void {
    this.onopen?.({})
  }
  message(data: string): void {
    this.onmessage?.({ data })
  }
  drop(): void {
    this.onclose?.({})
  }
}
