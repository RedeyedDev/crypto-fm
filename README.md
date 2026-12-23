![Crypto FM](public/crypto-fm-wave.gif)

# Crypto FM

A generative electronic music station played by the cryptocurrency market. Live trades in BTC, ETH, SOL, HYPE and DOGE steer a bassline, a lead, an arpeggiator, percussion and hi-hats in real time.

The music is composed by deterministic rules, not by an AI model. The same market data always produces the same music. It reacts to the market and does not predict it; nothing here is a financial indicator.

## Setup

Requires Node 22 or newer. There is no backend, API key or account.

```sh
npm install
npm run dev
```

Open the printed address and press **Play** (or Space). Browsers only allow sound after a click.

| Task | Command |
|---|---|
| Development server | `npm run dev` |
| Production build | `npm run build` |
| Type check | `npm run typecheck` |
| Lint | `npm run lint` |
| Unit tests | `npm test` |
| End-to-end tests | `npm run test:e2e` (first time: `npx playwright install chromium`) |

### Deployment

Every push to `main` runs lint, type check and unit tests, builds the app and publishes it to GitHub Pages (`.github/workflows/deploy-pages.yml`). In the repository settings, Pages must use "GitHub Actions" as its source.

### Listener counter

"12 listening" in the header is the number of open pages that are playing right now. It needs a small server, because the pages cannot see each other. The development server includes it. In production:

1. Run `npm run listeners` next to the site (Node 22.18 or newer, no dependencies, port from `PORT`, default 8787).
2. Forward `/listeners` to it. For nginx:
   ```nginx
   location = /listeners {
     proxy_pass http://127.0.0.1:8787;
     proxy_http_version 1.1;
     proxy_set_header Connection "";
     proxy_read_timeout 1h;
   }
   ```
3. Build with `VITE_LISTENERS_URL=/listeners npm run build`.

Without `VITE_LISTENERS_URL`, or while the server does not answer, no number is shown. The counter stores nothing: no cookies, identifiers or addresses. It counts pages, not people, so two tabs are two listeners, and it does not defend itself against someone opening many connections on purpose; limit connections per address in the proxy if that matters.

## Two views, one station

- **Listen** is the radio: the wordmark, the visualizer, the genre dial, the five coins and the transport.
- **Studio** (`#studio`) is the console: tempo, key, a mixer strip per instrument, sensitivities, the event log and the recordings.

Switching between them changes only the presentation; the music keeps playing. In the visualizer every slab is a frequency band, and it lights up with the name of the coin when that coin plays a note at that pitch. While the station is stopped, the slabs show the traded volume of the last minutes. The needle of the genre dial stands at the current tempo.

## Market data

| Asset | Venue | Feed |
|---|---|---|
| BTC, ETH, SOL, DOGE | Binance spot (USDT pairs) | `<symbol>@aggTrade` combined stream |
| HYPE | Hyperliquid perpetual | `trades` subscription |

Trades pass through these steps before they can influence anything:

1. **Outlier filter.** Rejects invalid prints and prices more than 2% from the median of recent trades. Twelve rejections in a row are accepted as a real move.
2. **Rolling metrics,** every 500 ms: 10 s price change, momentum (5 s against 30 s average), 30 s volatility, 10 s volume and trade frequency, 30 s buy/sell imbalance.
3. **Rolling normalization.** Each metric is compared with its own last five minutes, so quiet and busy coins both use the full range. Values fade in from neutral during the first 15 s.
4. **Smoothing.**

**Connection handling.** A lost socket reconnects with exponential backoff (1 s to 30 s, ±20% jitter), and Binance alternates between two endpoints. A socket that stays open but delivers nothing is replaced. An asset without trades for 30 s is marked stale: its instrument fades out and stays silent until trades return.

**Simulation** is a separate, labeled mode. The app never switches to it by itself, and no history is carried over between modes.

## How the market plays the music

| Market input | Musical parameter | What changes |
|---|---|---|
| BTC momentum | Bassline | Strength sets the number of notes and the interval choice, direction makes the line rise or fall, volatility adds octave jumps |
| ETH price change | Lead melody | Size sets the number of notes, direction the contour, volatility the range |
| SOL volatility | Arpeggiator | Volatility sets the note rate, price change the direction, volume the octave span |
| HYPE trading activity | Percussion | Activity sets the intensity and backbeat, buying adds syncopated kicks, volatility adds phrase-end fills |
| DOGE trade frequency | Hi-hats | Frequency selects the pattern, volume opens the hats and strengthens accents, imbalance moves the accent |
| Total volume | Rhythmic density | Share of the optional notes that play, in every part, and how often chords appear |
| Market volatility | Filter and tempo | Filter cutoff and sweep depth, tempo within the range of the preset |
| Buy/sell imbalance | Stereo and tension | Buyers pull the field right, sellers left; the size selects tenser chords and wider leaps |

Each route has a sensitivity control. ×0 disconnects it from the market, ×1 is the design of the preset, ×2 doubles it. The event log lists every change with the metric that caused it.

### Musical rules

- Music is written in 4-bar phrases. Pattern choices change at phrase boundaries; density and velocity follow from bar to bar.
- Every pitch is built from degrees of the selected scale. Melody notes on strong beats and at phrase ends land on chord tones.
- Optional notes have fixed thresholds. A busier market adds notes in a stable order instead of reshuffling the pattern.
- Random choices come from a seeded generator. The seed is derived from the prices at the moment Play is pressed.
- A pattern choice is held for at least 6 s, with hysteresis at the boundaries.

### Safety limits

- Tempo stays inside the range of the preset and moves by at most 1 BPM per second (6 by hand).
- No fader can boost a signal above unity gain.
- The output passes a compressor, a limiter and a soft clipper that cannot exceed 97% of full scale.

## Presets

| Preset | BPM | Default key |
|---|---|---|
| Minimal Techno | 120–128 | A minor |
| Deep House | 115–124 | C dorian |
| Ambient | 60–85 | D lydian |
| Dark Techno | 125–138 | D phrygian |
| Cyberpunk | 90–115 | F♯ minor |

A preset is a data file in `src/music/presets/` with its own patterns, harmony, sounds, effects and sensitivities. Loading one also loads its key and sensitivities. While music plays, the change happens on the next bar line.

## Sponsors

Sponsors are listed in `src/ui/sponsors.ts`. There are three slots:

- `stations`: one line under a station's name on the genre dial.
- `offAir`: the large slot in Listen, only visible while nothing plays.
- `onAir`: a name in the bottom bar, only visible while music plays.

A booking can have a `firstDay` and a `lastDay`, so it starts and ends without a new build:

```ts
offAir: [
  { name: 'Acme', url: 'https://acme.example/', firstDay: '2027-01-01', lastDay: '2027-01-31' },
  { name: 'Next one', url: 'https://next.example/', firstDay: '2027-02-01', lastDay: '2027-02-28' },
],
```

Both days count in full, in UTC, by the clock of the visitor's device. `npm test` rejects dates that don't exist or are the wrong way round, and the deployment runs it. The list is part of the public page, so future sponsors can be found in its source before their first day.

The off-air slot shows the sponsor's name and `line`, a `logo`, or a finished picture. For a picture, put a file of 1200 × 628 px (JPG, PNG or WebP, up to about 200 KB) into `public/sponsors/` and set `banner: 'sponsors/acme.jpg'`. It is shown between 290 and 611 px wide, always whole, so text in it should be at least 60 px high.

Sponsors of one slot whose days overlap take turns: they change every 20 seconds, starting with a random one, and wait while the pointer is on the slot or the tab is hidden. Empty slots take up no space. Every slot is labelled "Sponsor" and opens in a new tab.

To see the slots with invented sponsors, run `npm run dev` and open `/?sponsors=demo`, or `/?sponsors=none` for empty slots; neither is part of the production build.

## Recording and MIDI

- **Record** captures audio and MIDI together, starting on the next bar line.
- **Audio** downloads as WAV or in the browser's own format (WebM or M4A). The master volume does not affect the recording; channel faders, mute and solo do.
- **MIDI** is a format 1 file with a tempo track and one track per instrument, ready for FL Studio and other DAWs. All instruments are exported, including muted ones. Drums use General MIDI notes on channel 10.
- **MIDI output** sends the notes live to a hardware or virtual device in browsers with Web MIDI. Muted channels are not sent.

## Architecture

```
market/providers ─ trades ─► market/normalize ─ snapshot ─► music/mapper ─ params ─► audio/sequencer ─► audio/engine
   (sockets, simulation)        (metrics)          │         (+ event log)              │ music/composer      │ Tone.js
                                                   ▼                                    ▼                     ▼
                                             store/station  ◄──────── app/station ───────────► recording (audio, MIDI)
                                                   ▼
                                                  ui
```

| Folder | Responsibility |
|---|---|
| `src/market/` | Venue connections, simulation, metrics. Knows nothing about music. |
| `src/music/` | Theory, presets, market-to-music mapping, composer. Pure functions and small state machines, no audio and no clock. |
| `src/audio/` | Step sequencer, mixer rules, Tone.js voices and effects. |
| `src/recording/` | Takes, MIDI file writer, WAV encoder, Web MIDI output. |
| `src/store/` | Application state (Zustand), data only. |
| `src/app/` | `Station`, the controller that connects the modules, and the client of the listener counter. |
| `server/` | The listener counter. The only part that runs on a server, and optional. |
| `src/ui/` | React components. They read the store and call `Station`. `ListenView` and `StudioView` share the header and the transport. |

Decisions worth knowing:

- **Two clocks.** Market snapshots arrive on their own 500 ms timer. The audio scheduler runs on Tone's transport and picks up the latest parameters at the next bar or beat, so network jitter cannot disturb the timing.
- **The composer is pure.** Parameters, preset, key, seed and bar number go in, notes come out. This makes the music testable without audio, and it is why audio and MIDI always match.
- **Colour has one meaning.** Off-white is sound, lime is live market data and whatever it triggers, amber is missing or simulated data, red is recording.

## Known limitations

- Live mode needs direct access to Binance and Hyperliquid. Where a venue is blocked, its instruments stay silent and the status shows the reconnection attempts.
- Metrics need a few minutes of data before the rolling baseline is fully representative.
- Recordings are held in memory until the page closes; the browser asks before closing a tab with recordings that were not downloaded. A WAV file takes about 11 MB per minute, and converting needs several times that in memory.
- Audio and MIDI of a take start on the same bar, but the audio file has roughly 100 ms of silence before the first beat.
- Volumes from Binance (USDT) and Hyperliquid (USD) are added as if they were the same currency.
- Tests run in Chromium. Web MIDI output has not been tested with a physical device.
