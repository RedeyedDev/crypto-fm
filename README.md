![Crypto FM](public/crypto-fm-wave.gif)

# Crypto FM

A generative electronic music station played by the cryptocurrency market. Live trades in BTC, ETH, SOL, HYPE and DOGE steer a bassline, a lead, an arpeggiator, percussion and hi-hats in real time. The mood of the whole market, from Despair to Euphoria, sets the harmony, and the listener chooses the vibe, from Pop to Weird.

Don't watch the market. Feel it.

The music is composed by deterministic rules, not by an AI model. The same market data always produces the same music. It reacts to the market and does not predict it; nothing here is a financial indicator.

## Setup

Requires Node 22.22.2, 24.15 or 26, or a later release of one of these lines. There is no backend, API key or account.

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

- **Listen** is the radio: the wordmark, the market mood, the visualizer, the genre dial, the five coins and the transport.
- **Studio** (`#studio`) is the console: tempo, key, the Mood Engine, a mixer strip per instrument, sensitivities, the event log and the recordings.

Switching between them changes only the presentation; the music keeps playing. In the visualizer every slab is a frequency band, and it lights up with the name of the coin when that coin plays a note at that pitch. While the station is stopped, the slabs show the traded volume of the last minutes. The needle of the genre dial stands at the current tempo.

## Market data

| Asset | Venue | Feed |
|---|---|---|
| BTC, ETH, SOL, DOGE | Binance spot (USDT pairs) | `<symbol>@aggTrade` combined stream |
| HYPE | Hyperliquid perpetual | `trades` subscription |

The order books of the same venues support the market mood. They run on their own sockets, so losing them never affects the trades:

| Asset | Feed | Synchronization |
|---|---|---|
| BTC, ETH, SOL, DOGE | `<symbol>@depth@1000ms` and a REST snapshot of 1000 levels | Local book: updates are buffered, matched with the snapshot by update ID and applied in sequence. A gap discards the book and starts over. |
| HYPE | `l2Book` with `nSigFigs: 4` | Every message is a complete book; late ones are dropped. |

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
| HYPE trading activity | Percussion | Activity sets the intensity and backbeat (Cyberpunk and drum & bass always have one), buying adds syncopated kicks, volatility adds phrase-end fills |
| DOGE trade frequency | Hi-hats | Frequency selects the pattern, volume opens the hats and strengthens accents, imbalance moves the accent |
| Total volume | Rhythmic density | Share of the optional notes that play in bassline, arpeggio, percussion and hi-hats, but not in the lead. In Minimal Techno also how often the chord stabs appear. With the Mood Engine on, energy has the larger share |
| Market volatility | Filter and tempo | Filter cutoff and sweep depth, tempo within the range of the preset. With the Mood Engine on, mood shares the filter, and energy sets the tempo and the sweep |
| Buy/sell imbalance | Stereo and tension | Buyers pull the field right, sellers left; the size adds notes to the chords. With the Mood Engine off, it also selects tenser progressions and wider leaps |

Each route has a sensitivity control. ×0 cuts off this input, ×1 is the design of the preset, ×2 doubles it. Mood and energy have controls of their own. The event log lists every change with the metric that caused it.

## Market mood

The Mood Engine reads two independent numbers from the market and lets them shape the whole composition. Every coin still plays its own instrument. Switched off in Studio, the music is note for note what the presets alone produce.

- **Mood**, −100 to +100: selling against buying pressure.
- **Energy**, 0 to 100: how intense the trading is, in either direction.

A slow decline (−45, 15) and a crash (−90, 95) are both dark, but one is a slow lament and the other a storm. The states are a creative reading of the market, not a forecast.

### Calculation

**Mood** of a coin is a weighted mean of three signals, each normalized to −1..1:

| Signal | Weight | Source |
|---|---|---|
| Executed trades | 60% | Aggressive buying minus aggressive selling, as a share of the traded value. Binance reports the maker side (`m: true` is an aggressive sell), Hyperliquid the aggressor (`B` or `A`). |
| Momentum | 25% | Price move of the window, relative to a typical move of that coin over the same time |
| Order book | 15% | Bids against asks within 25 bps of the mid price. Near orders count more, and no 2.5 bps step counts for more than three times the median step, so a single wall cannot dominate. |

A missing signal is not neutral: its weight goes to the others. The order book only ever supports executed trades. Without trades it is ignored.

**Energy** combines volatility (40%), traded value (35%) and trade frequency (25%), each on a logarithmic scale around what is normal for the coin. The reference slowly follows the coin's own level.

Three rolling windows run side by side:

| Window | Used for |
|---|---|
| 30 seconds | Bursts: a fill and a richer chord. 40% of Energy. |
| 5 minutes | The mood. 60% of Energy. |
| 15 minutes | How far the chord progression develops. A change against this trend needs more evidence. |

The market is the weighted mean of the coins: BTC 35%, ETH 25%, SOL 15%, HYPE and DOGE 12.5% each. A coin without fresh trades is left out and its weight is shared by the others. If less than half of the total weight is left, the mood is scaled down, so one small coin cannot speak for the market.

### States

| State | Mood |
|---|---|
| Despair | below −60 |
| Melancholy | −60 to −20 |
| Neutral | −20 to +20 |
| Optimism | +20 to +60 |
| Euphoria | above +60 |

A score exactly on a boundary belongs to the state nearer to Neutral. To change the state, the mood has to pass the boundary by 5 points (10 against the 15-minute trend) and stay there for 6 seconds, or 2 when it is far beyond. A state lasts at least 45 seconds. During warm-up the mood fades in from 0 and the state waits. Without fresh trades the state is held and marked, and it continues when trades return. The app never fills a gap with simulated data.

### What the music does

| State | Harmony | Melody | Sound |
|---|---|---|---|
| Despair | Darkest mode, bare minor chords | Low, narrow, short notes with hard accents | Dull, resonant at high energy, closed hi-hats |
| Melancholy | Minor sevenths | Long, falling phrases | Soft and muffled, closed hi-hats |
| Neutral | Added ninths, cool and open | One hook, repeated for a whole section | Close to the preset |
| Optimism | Brighter mode, added ninths | Rising phrases, more fifths in the bass | Opening treble and reverb |
| Euphoria | Brightest mode, major sevenths and ninths | High, wide leaps | Bright and open |

Energy sets the tempo, the filter sweep and how close the reverb sounds. It has a share in the rhythmic density and in how busy every instrument is, the largest in percussion, hi-hats and arpeggio. More energy also brings more fills and stronger hi-hat accents.

Every genre has its own modes, chord progressions and strength of expression (`mood` in `src/music/presets/`). Drums, bass rhythms, sounds and tempo range stay those of the genre:

| Preset | Despair | Melancholy | Neutral | Optimism | Euphoria |
|---|---|---|---|---|---|
| Minimal Techno | Phrygian | Minor | Dorian | Mixolydian | Major |
| Deep House | Harmonic minor | Minor | Dorian | Mixolydian | Major |
| Ambient | Phrygian | Minor | Mixolydian | Major | Lydian |
| Dark Techno | Phrygian | Harmonic minor | Minor | Dorian | Dorian |
| Cyberpunk | Phrygian | Minor | Dorian | Mixolydian | Lydian |
| Dancefloor DnB | Phrygian | Harmonic minor | Minor | Mixolydian | Major |
| Neurofunk | Phrygian | Harmonic minor | Minor | Minor | Dorian |
| Liquid DnB | Harmonic minor | Minor | Dorian | Major | Lydian |

**Chord loops.** Every state of a genre has three loops of four bars, from simple to developed, made of major and minor chords only. A loop starts on the tonic and ends on a chord that pulls back to it, for example i–VI–III–VII (Cyberpunk, Melancholy), i–III–v–IV (Deep House, Neutral) or I–V–vi–IV (Minimal Techno, Euphoria). Sevenths and ninths are added only where they fit the chord. Most genres wait for a tense market with them, Liquid DnB always plays them. A bar of drum & bass lasts only 1.4 seconds, so its simplest loops change the chord every two bars.

**Hook.** The melody is a one-bar figure that repeats while the chords change below it, and bends to each of them. A section of 16 bars has the form A A B A; in Neutral the hook stays the same throughout. Bassline, arpeggio and drums keep their pattern for the whole section, as long as the market does not ask for another one. The bass stays on root, fifth and octave, so the chords are easy to follow.

### Vibe

The genre decides about sounds and drums, the market about the mood. The knob under the genre dial decides how catchy or strange the composition is:

| Vibe | Chords | Melody | Bass |
|---|---|---|---|
| Pop | The loops of the genre | A hook in every bar | Root, fifth and octave |
| Underground | Two chords, long tonic | Up to three low notes, then a bar of silence | A busier riff with minor sevenths, louder than the rest |
| Soul | Sevenths and ninths, moving in fourths and fifths | Lower, with longer notes; those on the beat come a sixteenth late | Walks: the last note of a bar steps towards the next chord |
| Epic | Plain triads | Few long notes that climb through the phrase | Pulses in octaves |
| Weird | Stacked fourths, unexpected turns | A new two-bar line in every phrase | Everything the genre knows |

Pop is the default, and what this chapter describes. The other vibes have chord loops for every mode (`src/music/mood/vibes.ts`), so the mood still sets the mode: Underground in Euphoria is brighter than in Despair. Drums never change with the vibe.

**New hook** replaces the melody and nothing else. The knob and the button are heard from the next bar on. Both belong to the Mood Engine and disappear when it is switched off.

**Transitions.** All modes of a station share one tonic. A new mood waits for the next phrase. That phrase begins in the old mode and moves to the new one through chords that belong to both, and the phrase after it opens on the tonic. One phrase crosses at most two states. Chord voices move as little as possible, common notes stay where they are, and no note rings into a mode it does not belong to. Filter, treble, reverb and tempo glide.

**Follow mood** beside the scale lets the mood choose the mode. Choosing a scale by hand switches it off: the mood then still changes chords, melody, rhythm and sound, but not the scale.

### Listening to a situation

In Simulation, Studio offers market situations that always unfold in the same way: slow decline, sell-off, sideways, accumulation, rally, short reversals, bids without trades, and a lost connection. **Set by hand** replaces the measured mood and energy with two faders. It is labeled everywhere, exists only in Simulation and ends when you return to Live.

### Settings

Studio has the sensitivities for mood and energy (×0 to ×2). Everything else is in four files:

| File | Contents |
|---|---|
| `src/market/sentiment/config.ts` | Weights of signals and coins, window lengths, smoothing, warm-up, what is normal for each coin, limits for stale books |
| `src/music/mood/engine.ts` | Hysteresis, confirmation and minimum times, bursts, development |
| `src/music/mood/profiles.ts` | Chords, melody and dynamics of each state |
| `src/music/mood/vibes.ts` | Chord loops, melody, bass and balance of each vibe |

### Musical rules

- Music is written in 4-bar phrases, four to a section. Pattern choices change at phrase boundaries; density and velocity follow from bar to bar. What the listener changes by hand is heard on the next bar.
- Every pitch is built from degrees of the scale in use, chosen by the mood or by hand. Melody notes on strong beats and at phrase ends land on chord tones. With the Mood Engine on, so do all that are held for an eighth or longer or would rub against the chord. Only Weird lets long notes stay outside the chord.
- Optional notes have fixed thresholds. A busier market adds notes in a stable order instead of reshuffling the pattern.
- Random choices come from a seeded generator. The seed is derived from the prices at the moment Play is pressed.
- A pattern choice is held for at least 6 s, with hysteresis at the boundaries.

### Safety limits

- Tempo stays inside the range of the preset, never leaves 40 to 180 BPM, and moves by at most 1 BPM per second (6 by hand).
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
| Dancefloor DnB | 172–176 | G minor |
| Neurofunk | 172–178 | F phrygian |
| Liquid DnB | 170–175 | B dorian |

The three kinds of drum & bass share a broken beat: kick on the first and the eleventh sixteenth, snare on two and four in every bar. Bass, lead and arpeggio move at half the speed of the drums.

- **Dancefloor DnB** is the anthem: dense drums, a plain heavy bass, a bright lead.
- **Neurofunk** is the machine: a detuned reese bass whose filter growls in time with the bar, dry drums, hardly any melody.
- **Liquid DnB** is the warm one: a round sub, sevenths and ninths on soft pads, a light break with quiet snares in between.

A preset is a data file in `src/music/presets/` with its own patterns, harmony, sounds, effects and sensitivities. Loading one also loads its key and sensitivities; the vibe stays. While **Follow mood** is on, only the tonic of that key counts, because the mood chooses the scale. While music plays, the change happens on the next bar line.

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

The music under the Mood Engine is ordinary notes, so its harmony is part of every recording, MIDI file and MIDI output.

## Architecture

```
market/providers ─ trades, books ─► market/normalize ─ snapshot ─► music/mapper ─ params ─► audio/sequencer ─► audio/engine
   (sockets, simulation)        market/sentiment   │         music/mood                 │ music/composer      │ Tone.js
                                                   ▼                                    ▼                     ▼
                                             store/station  ◄──────── app/station ───────────► recording (audio, MIDI)
                                                   ▼
                                                  ui
```

| Folder | Responsibility |
|---|---|
| `src/market/` | Venue connections, simulation, metrics. Knows nothing about music. `sentiment/` turns trades and books into Mood and Energy. |
| `src/music/` | Theory, presets, market-to-music mapping, composer. Pure functions and small state machines, no audio and no clock. `mood/` holds the states, the transitions, the harmony and the vibes. |
| `src/audio/` | Step sequencer, mixer rules, Tone.js voices and effects. |
| `src/recording/` | Takes, MIDI file writer, WAV encoder, Web MIDI output. |
| `src/store/` | Application state (Zustand), data only. |
| `src/app/` | `Station`, the controller that connects the modules, and the client of the listener counter. |
| `server/` | The listener counter. The only part that runs on a server, and optional. |
| `src/ui/` | React components. They read the store and call `Station`. `ListenView` and `StudioView` share the header and the transport. |

To change how the station sounds, start with [docs/audio-engine.md](docs/audio-engine.md): it leads from each kind of change to its file, function and tests.

Decisions worth knowing:

- **Two clocks.** Market snapshots arrive on their own 500 ms timer. The audio scheduler runs on Tone's transport and picks up the latest parameters at the next bar or beat, so network jitter cannot disturb the timing.
- **The composer is pure.** Parameters, preset, key, seed and bar number go in, notes come out. This makes the music testable without audio, and it is why audio and MIDI always match.
- **Colour has one meaning.** Off-white is sound, lime is live market data and whatever it triggers, amber is missing or simulated data, red is recording. Mood has a scale of its own, from violet (selling) through grey to mint (buying).
- **Market and music may disagree for a moment.** The market can change its mood at any time, the music only between phrases. Listen and Studio show the state you hear and announce the next one. The event log has an entry for both moments.

## Known limitations

- Live mode needs direct access to Binance and Hyperliquid. Where a venue is blocked, its instruments stay silent and the status shows the reconnection attempts.
- Metrics need a few minutes of data before the rolling baseline is fully representative.
- Recordings are held in memory until the page closes; the browser asks before closing a tab with recordings that were not downloaded. A WAV file takes about 11 MB per minute, and converting needs several times that in memory.
- Audio and MIDI of a take start on the same bar, but the audio file has roughly 100 ms of silence before the first beat.
- Volumes from Binance (USDT) and Hyperliquid (USD) are added as if they were the same currency.
- The mood needs about a minute after the start before it can leave Neutral, and 15 minutes until the longest window is full.
- The order books add roughly 50 MB of traffic per hour. Their snapshots come from Binance's public REST API, which limits requests per address; after three failures the book counts as unavailable, the mood uses trades and momentum, and retries slow down to one every two minutes.
- Hyperliquid was measured at one book update every 18 seconds or so, although its documentation suggests a faster feed. The book of HYPE is therefore accepted for 45 seconds, the others for 10.
- What counts as normal energy was measured in December 2026. It adapts, but only partly and slowly, so a lasting change in trading activity calls for new values in `config.ts`.
- "Aggressive" buying and selling only covers these two venues, not the whole market.
- The end-to-end tests run in Chromium only. Web MIDI output has not been tested with a physical device.
