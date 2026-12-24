import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'

/** Replaces both exchanges with scripted sockets, so the tests never depend on the network. */
async function mockExchanges(page: Page) {
  const binance: WebSocketRoute[] = []
  let online = true
  // The order books run on their own sockets, beside the trades.
  const depth = (id: number) => ({ bids: [['44990', '2'], ['44800', '1']], asks: [['45010', '1'], ['45200', '1']], lastUpdateId: id })
  await page.route(/\/api\/v3\/depth/, (route) =>
    route.fulfill({ json: depth(100), headers: { 'access-control-allow-origin': '*' } }),
  )
  await page.routeWebSocket(/binance.*depth/, (ws) => {
    let id = 100
    const timer = setInterval(() => {
      id++
      for (const s of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT']) {
        const data = { e: 'depthUpdate', s, U: id, u: id, b: [['44990', '2']], a: [['45010', '1']] }
        ws.send(JSON.stringify({ stream: `${s.toLowerCase()}@depth@1000ms`, data }))
      }
    }, 200)
    ws.onClose(() => clearInterval(timer))
  })
  await page.routeWebSocket(/binance.*aggTrade/, (ws) => {
    if (!online) {
      void ws.close()
      return
    }
    binance.push(ws)
    const prices = { BTCUSDT: 45_000, ETHUSDT: 1_500, SOLUSDT: 57, DOGEUSDT: 0.048 }
    let n = 0
    const timer = setInterval(() => {
      for (const [s, price] of Object.entries(prices)) {
        const p = (price * (1 + Math.sin(n / 9) * 0.0005)).toFixed(6)
        const data = { e: 'aggTrade', s, p, q: '0.5', T: n, m: n % 3 === 0 }
        ws.send(JSON.stringify({ stream: `${s.toLowerCase()}@aggTrade`, data }))
      }
      n++
    }, 200)
    ws.onClose(() => clearInterval(timer))
  })
  await page.routeWebSocket(/hyperliquid/, (ws) => {
    ws.onMessage((message) => {
      if (!String(message).includes('subscribe')) return
      if (String(message).includes('l2Book')) {
        const timer = setInterval(() => {
          const levels = [[{ px: '64.4', sz: '9', n: 1 }], [{ px: '64.6', sz: '3', n: 1 }]]
          ws.send(JSON.stringify({ channel: 'l2Book', data: { coin: 'HYPE', time: 1, levels } }))
        }, 200)
        ws.onClose(() => clearInterval(timer))
        return
      }
      const timer = setInterval(() => {
        const row = { coin: 'HYPE', side: 'B', px: '64.5', sz: '2', time: 1 }
        ws.send(JSON.stringify({ channel: 'trades', data: [row] }))
      }, 200)
      ws.onClose(() => clearInterval(timer))
    })
  })
  return {
    goOffline: async () => {
      online = false
      await Promise.all(binance.map((ws) => ws.close()))
    },
  }
}

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })

/** Current meter reading of a channel, 0..1. */
const level = (page: Page, id: string) =>
  page.getByTestId(`level-${id}`).evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--level')))

async function startSimulation(page: Page) {
  await page.getByRole('radio', { name: 'Simulation' }).click()
  await expect(page.getByTestId('price-BTC')).not.toHaveText('—')
  await button(page, 'Play').click()
  await expect(button(page, 'Stop')).toBeVisible()
}


test('plays audible music from live data and stops', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/#studio')
  await expect(page).toHaveTitle('Crypto FM')
  await expect(page.getByRole('radio', { name: 'Live' })).toBeChecked()
  await expect(page.getByTestId('status-binance')).toHaveAttribute('data-state', 'open')
  await expect(page.getByTestId('status-hyperliquid')).toHaveAttribute('data-state', 'open')
  await expect(page.getByTestId('price-BTC')).toContainText('45,0')
  await expect(page.getByTestId('price-HYPE')).toHaveText('64.500')

  await button(page, 'Play').click()
  await expect.poll(() => level(page, 'perc')).toBeGreaterThan(0.05)
  await expect.poll(() => level(page, 'bass'), { timeout: 10_000 }).toBeGreaterThan(0.02)
  await button(page, 'Stop').click()
  await expect(button(page, 'Play')).toBeVisible()
  await expect.poll(() => level(page, 'perc')).toBeLessThan(0.02)
  expect(errors).toEqual([])
})

test('reports a lost connection, reconnects on its own schedule and never switches to simulation', async ({ page }) => {
  const exchanges = await mockExchanges(page)
  await page.goto('/')
  await expect(page.getByTestId('price-BTC')).toContainText('45,0')
  await exchanges.goOffline()
  await expect(page.getByTestId('status-binance')).toHaveAttribute('data-state', 'reconnecting')
  await expect(page.getByRole('radio', { name: 'Live' })).toBeChecked()
  await expect(page.getByText('Generated prices, not market data')).toBeHidden()
})

test('labels simulated data and returns to live', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/')
  await page.getByRole('radio', { name: 'Simulation' }).click()
  await expect(page.getByText('Generated prices, not market data')).toBeVisible()
  await expect(page.getByTestId('price-BTC')).toContainText(/^(59|60),/)
  await page.getByRole('radio', { name: 'Live' }).click()
  await expect(page.getByText('Generated prices, not market data')).toBeHidden()
  await expect(page.getByTestId('price-BTC')).toContainText('45,0')
})

test('mutes and solos channels', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/#studio')
  await startSimulation(page)
  await expect.poll(() => level(page, 'perc')).toBeGreaterThan(0.05)
  await button(page, 'Mute Percussion').click()
  await expect(button(page, 'Mute Percussion')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => level(page, 'perc')).toBeLessThan(0.02)
  await button(page, 'Mute Percussion').click()
  await expect.poll(() => level(page, 'perc')).toBeGreaterThan(0.05)
  await button(page, 'Solo Bassline').click()
  await expect.poll(() => level(page, 'perc')).toBeLessThan(0.02)
})

test('changes preset, key and tempo while playing', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/#studio')
  await startSimulation(page)
  const bpm = async () => Number(await page.getByTestId('bpm').textContent())
  for (const [name, min, max] of [
    ['Deep House', 115, 124],
    ['Ambient', 60, 85],
    ['Dark Techno', 125, 138],
    ['Cyberpunk', 90, 115],
    ['Dancefloor DnB', 172, 176],
    ['Neurofunk', 172, 178],
    ['Liquid DnB', 170, 175],
    ['Minimal Techno', 120, 128],
  ] as const) {
    await page.getByRole('radio', { name }).click()
    await expect.poll(async () => (await bpm()) >= min && (await bpm()) <= max).toBe(true)
  }
  await page.getByLabel('Key', { exact: true }).selectOption({ label: 'E' })
  await expect(button(page, 'Scale follows market mood')).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Scale', { exact: true }).selectOption({ label: 'Lydian' })
  await expect(button(page, 'Scale follows market mood')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByLabel('Scale', { exact: true })).toHaveValue('lydian')
  await page.getByLabel('Tempo', { exact: true }).fill('121')
  await expect(button(page, 'Tempo follows market energy')).toHaveAttribute('aria-pressed', 'false')
  await button(page, 'Mood Engine').click()
  await expect(button(page, 'Tempo follows market volatility')).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(bpm).toBe(121)
  await expect.poll(() => level(page, 'perc')).toBeGreaterThan(0.05)
  expect(errors).toEqual([])
})

test('records a take and exports audio and MIDI', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/#studio')
  await page.getByRole('radio', { name: 'Simulation' }).click()
  await button(page, 'Record').click()
  await expect(button(page, 'Finish recording')).toBeVisible()
  await page.waitForTimeout(3_000)
  await button(page, 'Finish recording').click()

  const save = async (name: string) => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('region', { name: 'Recordings' }).getByRole('button', { name: `Save ${name}`, exact: true }).click(),
    ])
    return { name: download.suggestedFilename(), data: await readFile(await download.path()) }
  }
  const midi = await save('MIDI')
  expect(midi.name).toMatch(/\.mid$/)
  expect(midi.data.subarray(0, 4).toString()).toBe('MThd')
  expect(midi.data.readUInt16BE(10)).toBe(7) // tempo track + six instruments
  const wav = await save('WAV')
  expect(wav.name).toMatch(/\.wav$/)
  expect(wav.data.subarray(8, 12).toString()).toBe('WAVE')
  expect(wav.data.length).toBeGreaterThan(200_000)
})

test('offers a finished take in Listen and warns before it would be lost', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/')
  await page.getByRole('radio', { name: 'Simulation' }).click()
  await button(page, 'Record').click()
  await expect(button(page, 'Finish recording')).toBeVisible()
  await page.waitForTimeout(1_000)
  await button(page, 'Stop').click()
  const notice = page.getByRole('group', { name: 'Finished recording' })
  await page.setViewportSize({ width: 360, height: 780 })
  await expect(notice.getByRole('button', { name: 'Hide this message' })).toBeInViewport({ ratio: 1 })
  await expect(notice.getByRole('button', { name: /^Save recording/ })).toBeVisible()

  const [dialog] = await Promise.all([page.waitForEvent('dialog'), page.close({ runBeforeUnload: true })])
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()

  const [download] = await Promise.all([page.waitForEvent('download'), notice.getByRole('button', { name: /^Save recording/ }).click()])
  expect(download.suggestedFilename()).toMatch(/\.wav$/)
  await expect(notice.getByRole('button', { name: /^Saved/ })).toBeVisible()
  await notice.getByRole('button', { name: 'Hide this message' }).click()
  await expect(notice).toBeHidden()
  // Nothing left to lose: the page closes without a question.
  await Promise.all([page.waitForEvent('close'), page.close({ runBeforeUnload: true })])
})

test('explains what changed the music', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/#studio')
  await page.getByRole('radio', { name: 'Simulation' }).click()
  const log = page.getByRole('region', { name: 'Event log' })
  await expect(log.getByRole('listitem').filter({ hasText: '→' }).first()).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => log.getByRole('listitem').count(), { timeout: 15_000 }).toBe(4)
  await log.getByRole('button', { name: /Show all/ }).click()
  await expect(log.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
})

test('feels the market: shows the mood, its sources and its history', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/')
  const meter = page.getByRole('group', { name: 'Market mood' })
  await expect(meter.getByTestId('mood-state')).toHaveText('Neutral')
  await expect(meter.getByRole('meter', { name: 'Market energy' })).toHaveAttribute('aria-valuenow', /^\d+$/)

  await button(page, 'Studio').click()
  const panel = page.getByRole('region', { name: 'Market mood' })
  await expect(panel.getByTestId('mood-BTC')).toContainText('Trades, book')
  await expect(panel.getByTestId('mood-HYPE')).toContainText('Trades, book')
  for (const id of ['fast', 'medium', 'slow']) await expect(panel.getByTestId(`window-${id}`)).toBeVisible()
  await expect(panel.getByRole('img', { name: /^Market mood and energy, last 15 minutes. Now mood/ })).toBeVisible()
  // Setting the mood by hand belongs to the simulation.
  await expect(button(page, 'Set mood by hand')).toHaveCount(0)

  await button(page, 'Mood Engine').click()
  await expect(panel.getByTestId('mood-state')).toHaveCount(0)
  await button(page, 'Listen').click()
  await expect(meter).toHaveCount(0)
  expect(errors).toEqual([])
})

test('turns the vibe and asks for a new hook while playing', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/')
  const vibe = page.getByRole('region', { name: 'Vibe' })
  const option = (name: string) => vibe.getByRole('radio', { name, exact: true })
  await expect(option('Pop')).toBeChecked()
  await expect(button(page, 'New hook')).toBeDisabled()
  await startSimulation(page)

  await option('Epic').click()
  await expect(option('Epic')).toBeChecked()
  await expect(vibe.getByTestId('vibe-line')).toHaveText('Big plain chords and long notes that climb', { timeout: 10_000 })
  await option('Epic').press('ArrowLeft')
  await expect(option('Soul')).toBeChecked()
  // The knob itself: its last position is on the lower right.
  const knob = vibe.locator('svg')
  const { width, height } = (await knob.boundingBox())!
  await knob.click({ position: { x: width * 0.95, y: height * 0.55 } })
  await expect(option('Weird')).toBeChecked()

  await button(page, 'New hook').click()
  await button(page, 'Studio').click()
  await expect(option('Weird')).toBeChecked()
  await expect.poll(() => level(page, 'bass'), { timeout: 10_000 }).toBeGreaterThan(0.02)
  await button(page, 'Mood Engine').click()
  await expect(vibe).toHaveCount(0)
  expect(errors).toEqual([])
})

test('calculates the mood from trades alone when the order books cannot be loaded', async ({ page }) => {
  await mockExchanges(page)
  await page.route(/\/api\/v3\/depth/, (route) => route.abort())
  await page.goto('/#studio')
  const btc = page.getByTestId('mood-BTC')
  await expect(btc).toContainText('Trades, no book', { timeout: 25_000 })
  await expect(page.getByTestId('status-binance')).toHaveAttribute('data-state', 'open')
  await expect(page.getByRole('region', { name: 'Event log' })).toContainText('falls back to trades and momentum')
})

test('auditions a mood by hand in Simulation, clearly labeled, and carries it into the music', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/#studio')
  await startSimulation(page)
  const panel = page.getByRole('region', { name: 'Market mood' })
  await button(page, 'Set mood by hand').click()
  await page.getByRole('slider', { name: 'Mood by hand' }).fill('0')
  await page.getByRole('slider', { name: 'Energy by hand' }).fill('90')
  await expect(panel.getByText('Set by hand, not market data')).toBeVisible()
  await page.getByRole('slider', { name: 'Mood by hand' }).fill('-45')
  // The state is decided now and heard from the next phrase on.
  await expect(panel.getByTestId('mood-state')).toHaveText('Melancholy', { timeout: 25_000 })
  await expect(panel.getByTestId('mood-mode')).toHaveText('A Minor')
  await expect(page.getByLabel('Scale', { exact: true })).toHaveValue('minor')
  await expect(page.getByRole('region', { name: 'Event log' })).toContainText('Melancholy')

  await page.getByRole('radio', { name: 'Live' }).click()
  await expect(panel.getByText('Set by hand, not market data')).toHaveCount(0)
  await expect(page.getByRole('slider', { name: 'Mood by hand' })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('simulates a chosen market situation', async ({ page }) => {
  await page.clock.install()
  await mockExchanges(page)
  await page.goto('/#studio')
  await page.getByRole('radio', { name: 'Simulation' }).click()
  await page.getByLabel('Simulated market').selectOption({ label: 'Sell-off' })
  await page.clock.runFor(65_000)
  const panel = page.getByRole('region', { name: 'Market mood' })
  await expect(panel.getByTestId('mood-state')).toHaveText('Despair')
  const log = page.getByRole('region', { name: 'Event log' })
  await log.getByRole('button', { name: /Show all/ }).click()
  await expect(log.getByRole('listitem').filter({ hasText: 'heavy selling pressure' })).toHaveCount(1)
})

test('keeps playing while the view changes', async ({ page }) => {
  const errors = collectErrors(page)
  await mockExchanges(page)
  await page.goto('/')
  await startSimulation(page)
  await expect(page.getByRole('status')).toHaveText('Simulated')
  await button(page, 'Studio').click()
  await expect.poll(() => level(page, 'perc')).toBeGreaterThan(0.05)
  const bar = async () => Number(/bar (\d+)/.exec((await page.getByText(/^BPM, bar/).textContent()) ?? '')?.[1])
  await expect.poll(bar, { timeout: 10_000 }).toBeGreaterThan(2)
  const before = await bar()
  await button(page, 'Listen').click()
  await expect(button(page, 'Stop')).toBeVisible()
  await button(page, 'Studio').click()
  // A restart would begin again at bar 1.
  await expect.poll(bar).toBeGreaterThanOrEqual(before)
  await page.goBack()
  await expect(page.getByRole('group', { name: 'BTC plays Bassline' })).toBeVisible()
  await expect(button(page, 'Stop')).toBeVisible()
  expect(errors).toEqual([])
})

test('tunes the genre dial with the keyboard', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/')
  await page.getByRole('radio', { name: 'Minimal Techno' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Dark Techno' })).toBeChecked()
  await expect(page.getByRole('radio', { name: 'Dark Techno' })).toBeFocused()
  await expect.poll(async () => Number(await page.getByTestId('bpm').textContent())).toBeGreaterThanOrEqual(125)
})

test('shows a chosen station whole, on a desktop and on phones', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/')
  const dial = page.getByRole('radiogroup', { name: 'Genre' })
  await expect(dial.getByRole('radio')).toHaveCount(8)
  for (const width of [1440, 1024, 390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    // The slowest, one in the middle, and the three that share almost the same tempo.
    for (const name of ['Ambient', 'Deep House', 'Liquid DnB', 'Dancefloor DnB', 'Neurofunk']) {
      const station = dial.getByRole('radio', { name })
      await station.click()
      await expect(station).toBeChecked()
      const label = station.getByText(name, { exact: true })
      await expect(label).toBeInViewport({ ratio: 1 })
      expect(await label.evaluate((el) => el.scrollWidth - el.clientWidth), `${name} at ${width}`).toBeLessThanOrEqual(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  }
})

test('holds the wordmark still when reduced motion is requested', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await mockExchanges(page)
  await page.goto('/')
  await startSimulation(page)
  const wave = () => page.locator('h1 mask path').getAttribute('d')
  const before = await wave()
  await page.waitForTimeout(700)
  expect(await wave()).toBe(before)
})

test('leaves no trace of the sponsor slots when nothing is booked', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/?sponsors=none')
  await startSimulation(page)
  await expect(page.getByText('Sponsor', { exact: false })).toHaveCount(0)
  await button(page, 'Stop').click()
  await expect(button(page, 'Play')).toBeVisible()
  await expect(page.getByText('Sponsor', { exact: false })).toHaveCount(0)
})

test('swaps the large sponsor for a name in the bottom bar while music plays', async ({ page }) => {
  await mockExchanges(page)
  await page.goto('/?sponsors=demo')
  // The slots start with a random sponsor. Station sponsors are named "Sponsor: ...", with a colon.
  const offAir = page.getByRole('main').getByRole('link', { name: /^Sponsor [A-Z].*\.$/ })
  const onAir = page.getByRole('link', { name: /^Sponsor [A-Z][^.]*$/ })
  await expect(offAir).toBeVisible()
  await expect(offAir).toHaveAttribute('target', '_blank')
  await expect(offAir).toHaveAttribute('rel', /sponsored/)
  await expect(onAir).toHaveCount(0)

  await startSimulation(page)
  await expect(offAir).toHaveCount(0)
  await expect(onAir).toBeVisible()
  await expect(onAir).toHaveAttribute('rel', /sponsored/)
  await expect(page.getByRole('link', { name: 'Sponsor: Sample Records' })).toBeVisible()
  await button(page, 'Studio').click()
  await expect(onAir).toBeVisible()

  // A finished recording needs the room more.
  await button(page, 'Record').click()
  await button(page, 'Finish recording').click()
  await expect(button(page, /^Save recording/)).toBeVisible()
  await expect(onAir).toBeHidden()
  await button(page, 'Hide this message').click()
  await expect(onAir).toBeVisible()

  await button(page, 'Stop').click()
  await expect(onAir).toHaveCount(0)
})

test('shows a picture banner whole on a phone and on a desktop', async ({ page }) => {
  await page.clock.install()
  await mockExchanges(page)
  await page.goto('/?sponsors=demo')
  const banner = page.getByRole('img', { name: /^Mockup Coffee/ })
  for (let turn = 0; turn < 4 && !(await banner.isVisible()); turn++) await page.clock.fastForward(20_000)
  for (const viewport of [{ width: 360, height: 740 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport)
    const box = (await banner.boundingBox())!
    expect(box.width / box.height).toBeCloseTo(1200 / 628, 1)
    expect(box.width).toBeGreaterThan(280)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
  }
})

test('lets sponsors take turns, but not under the pointer', async ({ page }) => {
  await page.clock.install()
  await mockExchanges(page)
  await page.goto('/?sponsors=demo')
  const offAir = page.getByRole('main').getByRole('link', { name: /^Sponsor [A-Z].*\.$/ })
  const first = await offAir.innerText()
  await page.clock.fastForward(20_000)
  await expect(offAir).not.toHaveText(first, { useInnerText: true })

  const second = await offAir.innerText()
  await offAir.hover()
  await page.clock.fastForward(60_000)
  await expect(offAir).toHaveText(second, { useInnerText: true })
})

test('shows how many people are listening', async ({ page }) => {
  await mockExchanges(page)
  const asked: string[] = []
  await page.route('**/listeners?*', (route) => {
    asked.push(new URL(route.request().url()).search)
    return route.fulfill({ contentType: 'text/event-stream', body: 'data: 1204\n\n' })
  })
  await page.goto('/')
  await expect(page.getByText('1,204 listening')).toBeVisible()
  await startSimulation(page)
  await expect.poll(() => asked.at(-1)).toBe('?playing=1')
})

test('shows no listener count when the counter does not answer', async ({ page }) => {
  await mockExchanges(page)
  await page.route('**/listeners?*', (route) => route.fulfill({ status: 503 }))
  await page.goto('/')
  await startSimulation(page)
  await expect(page.getByText(/listening$/)).toHaveCount(0)
})

test('fits a phone screen', async ({ page }) => {
  await mockExchanges(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  await page.goto('/')
  await expect(button(page, 'Play')).toBeInViewport()
  expect(await overflow()).toBeLessThanOrEqual(0)

  await button(page, 'Studio').click()
  await expect(button(page, 'Play')).toBeInViewport()
  await expect(button(page, 'Mute Bassline')).toBeHidden()
  await button(page, 'Bassline controls').click()
  await expect(button(page, 'Mute Bassline')).toBeVisible()
  expect(await overflow()).toBeLessThanOrEqual(0)
})
