// @vitest-environment node
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createListenerCounter } from './listeners.ts'
import type { ListenerCounterOptions } from './listeners.ts'

let server: Server
const pages: AbortController[] = []

async function start(options?: ListenerCounterOptions): Promise<string> {
  server = createServer(createListenerCounter({ settleMs: 5, ...options }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/listeners`
}

/** A page as the server sees it: an open stream, with the numbers it has received. */
async function openPage(url: string, playing: boolean) {
  const controller = new AbortController()
  pages.push(controller)
  const response = await fetch(`${url}?playing=${playing ? 1 : 0}`, { signal: controller.signal })
  const numbers: number[] = []
  void (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of response.body!) {
      for (const [, n] of decoder.decode(chunk as Uint8Array).matchAll(/data: (\d+)/g)) numbers.push(Number(n))
    }
  })().catch(() => {})
  return { response, latest: () => numbers.at(-1), close: () => controller.abort() }
}

afterEach(() => {
  pages.splice(0).forEach((page) => page.abort())
  server.closeAllConnections()
  server.close()
})

describe('listener counter', () => {
  it('counts pages that play and tells everyone, including those who do not', async () => {
    const url = await start()
    const visitor = await openPage(url, false)
    await vi.waitFor(() => expect(visitor.latest()).toBe(0))
    const first = await openPage(url, true)
    const second = await openPage(url, true)
    await vi.waitFor(() => expect([visitor, first, second].map((page) => page.latest())).toEqual([2, 2, 2]))
    second.close()
    await vi.waitFor(() => expect(visitor.latest()).toBe(1))
    first.close()
    await vi.waitFor(() => expect(visitor.latest()).toBe(0))
  })

  it('can be read from another origin and is never cached', async () => {
    const { response } = await openPage(await start(), false)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    expect(response.headers.get('cache-control')).toContain('no-cache')
  })

  it('refuses other methods and more pages than it can serve', async () => {
    const url = await start({ maxStreams: 1 })
    expect((await fetch(url, { method: 'POST' })).status).toBe(405)
    await openPage(url, true)
    expect((await fetch(url)).status).toBe(503)
  })
})
