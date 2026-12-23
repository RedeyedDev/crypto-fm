import type { IncomingMessage, ServerResponse } from 'node:http'

export interface ListenerCounterOptions {
  /** Open pages served at once. Further ones get 503 and simply show no number. */
  maxStreams?: number
  /** Changes within this time are announced together. */
  settleMs?: number
  /** Silent connections are dropped by proxies, so every page hears something this often. */
  keepAliveMs?: number
}

/**
 * Counts the pages that are playing right now.
 *
 * Every open page holds one server-sent event stream (`?playing=1` or `0`), and the
 * stream itself is the presence: when the page goes away, so does the listener.
 * Nothing is stored, there are no cookies, identifiers or addresses.
 */
export function createListenerCounter(options: ListenerCounterOptions = {}) {
  const { maxStreams = 5_000, settleMs = 500, keepAliveMs = 25_000 } = options
  const streams = new Map<ServerResponse, boolean>()
  let announced = 0
  let settling: NodeJS.Timeout | null = null

  const count = () => [...streams.values()].filter(Boolean).length

  const announceSoon = () => {
    settling ??= setTimeout(() => {
      settling = null
      const listeners = count()
      if (listeners === announced) return
      announced = listeners
      for (const stream of streams.keys()) stream.write(`data: ${listeners}\n\n`)
    }, settleMs).unref()
  }

  setInterval(() => {
    for (const stream of streams.keys()) stream.write(': still here\n\n')
  }, keepAliveMs).unref()

  return (request: IncomingMessage, response: ServerResponse): void => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end()
      return
    }
    if (streams.size >= maxStreams) {
      response.writeHead(503).end()
      return
    }
    const { searchParams } = new URL(request.url ?? '/', 'http://localhost')
    streams.set(response, searchParams.get('playing') === '1')
    response.on('close', () => {
      streams.delete(response)
      announceSoon()
    })
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      // nginx would otherwise hold the numbers back.
      'X-Accel-Buffering': 'no',
    })
    response.write(`retry: 5000\ndata: ${count()}\n\n`)
    announceSoon()
  }
}
