import type { ConnectionState } from '../types'

/** The subset of the browser WebSocket API this module relies on (easy to fake in tests). */
export interface WebSocketLike {
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: ((event: unknown) => void) | null
  onerror: ((event: unknown) => void) | null
  send(data: string): void
  close(): void
}

export type SocketFactory = (url: string) => WebSocketLike

export interface BackoffOptions {
  baseMs: number
  maxMs: number
  factor: number
  /** Fraction of the delay randomized in both directions (0.2 = ±20%). */
  jitter: number
}

export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 1_000, maxMs: 30_000, factor: 2, jitter: 0.2 }

export interface SocketStatus {
  state: ConnectionState
  attempt: number
  lastMessageAt: number | null
  retryAt: number | null
}

export interface ReconnectingSocketOptions {
  /** Endpoints tried in rotation; a failed attempt moves on to the next one. */
  urls: readonly string[]
  onMessage: (data: string) => void
  onStatus: (status: SocketStatus) => void
  /** Called on every (re)connection, e.g. to send subscriptions. */
  onOpen?: (send: (data: string) => void) => void
  /** Application-level keep-alive sent while the socket is open. */
  heartbeat?: { intervalMs: number; message: string }
  /** Force a reconnect when an open socket delivers nothing for this long. */
  idleTimeoutMs?: number
  backoff?: Partial<BackoffOptions>
  createSocket?: SocketFactory
  now?: () => number
  random?: () => number
}

/** Delay before reconnection attempt number `attempt` (1-based), without jitter. */
export function backoffDelay(attempt: number, backoff: BackoffOptions = DEFAULT_BACKOFF): number {
  return Math.min(backoff.maxMs, backoff.baseMs * Math.pow(backoff.factor, Math.max(0, attempt - 1)))
}

/**
 * A WebSocket that keeps itself alive: exponential backoff with jitter, endpoint
 * rotation, optional heartbeat, and a watchdog for connections that stay open
 * but go silent.
 */
export class ReconnectingSocket {
  private readonly options: ReconnectingSocketOptions
  private readonly backoff: BackoffOptions
  private readonly now: () => number
  private readonly random: () => number
  private readonly createSocket: SocketFactory

  private socket: WebSocketLike | null = null
  private running = false
  private urlIndex = 0
  private status: SocketStatus = { state: 'idle', attempt: 0, lastMessageAt: null, retryAt: null }
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private lastPublishedAt = 0
  private readonly handleOnline = () => this.retryNow()

  constructor(options: ReconnectingSocketOptions) {
    this.options = options
    this.backoff = { ...DEFAULT_BACKOFF, ...options.backoff }
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike)
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.urlIndex = 0
    this.setStatus({ state: 'connecting', attempt: 0, lastMessageAt: null, retryAt: null })
    if (typeof window !== 'undefined') window.addEventListener('online', this.handleOnline)
    this.connect()
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    if (typeof window !== 'undefined') window.removeEventListener('online', this.handleOnline)
    this.clearTimers()
    this.dropSocket()
    this.setStatus({ state: 'idle', attempt: 0, lastMessageAt: null, retryAt: null })
  }

  /** Skips the remaining backoff delay (used when the browser comes back online). */
  retryNow(): void {
    if (!this.running || this.status.state !== 'reconnecting') return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
    this.connect()
  }

  private connect(): void {
    const url = this.options.urls[this.urlIndex % this.options.urls.length]
    let socket: WebSocketLike
    try {
      socket = this.createSocket(url)
    } catch {
      this.handleDisconnect()
      return
    }
    this.socket = socket

    socket.onopen = () => {
      if (this.socket !== socket) return
      this.setStatus({ ...this.status, state: 'open', retryAt: null })
      this.armIdleTimer()
      const { heartbeat } = this.options
      if (heartbeat) {
        this.heartbeatTimer = setInterval(() => this.send(heartbeat.message), heartbeat.intervalMs)
      }
      this.options.onOpen?.((data) => this.send(data))
    }
    socket.onmessage = (event) => {
      if (this.socket !== socket) return
      // Only a connection that actually delivers data counts as healthy.
      const now = this.now()
      const notable = this.status.attempt !== 0 || this.status.lastMessageAt === null
      this.status = { ...this.status, attempt: 0, lastMessageAt: now }
      // Busy feeds deliver hundreds of frames per second: after the first frame,
      // publish the timestamp at most once a second.
      if (notable || now - this.lastPublishedAt >= 1_000) this.setStatus(this.status)
      this.armIdleTimer()
      if (typeof event.data === 'string') this.options.onMessage(event.data)
    }
    socket.onclose = () => {
      if (this.socket === socket) this.handleDisconnect()
    }
    socket.onerror = () => {
      if (this.socket === socket) this.handleDisconnect()
    }
  }

  private send(data: string): void {
    try {
      this.socket?.send(data)
    } catch {
      // A failed send means the socket is dying; the close handler will reconnect.
    }
  }

  private handleDisconnect(): void {
    this.clearTimers()
    this.dropSocket()
    if (!this.running) return
    const attempt = this.status.attempt + 1
    const jitter = 1 + this.backoff.jitter * (this.random() * 2 - 1)
    const delay = Math.round(backoffDelay(attempt, this.backoff) * jitter)
    this.urlIndex++
    this.setStatus({ ...this.status, state: 'reconnecting', attempt, retryAt: this.now() + delay })
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.connect()
    }, delay)
  }

  private armIdleTimer(): void {
    const { idleTimeoutMs } = this.options
    if (!idleTimeoutMs) return
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.handleDisconnect(), idleTimeoutMs)
  }

  /** Detaches handlers first so a late close event from the old socket is ignored. */
  private dropSocket(): void {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    try {
      socket.close()
    } catch {
      // Already closed.
    }
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.idleTimer) clearTimeout(this.idleTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.retryTimer = null
    this.idleTimer = null
    this.heartbeatTimer = null
  }

  private setStatus(status: SocketStatus): void {
    this.status = status
    this.lastPublishedAt = this.now()
    this.options.onStatus(status)
  }
}
