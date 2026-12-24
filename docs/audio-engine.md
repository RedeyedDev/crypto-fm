# Audio engine

For anyone who changes how Crypto FM sounds. It says where things are, when a change is heard, and what breaks easily, so you can open two files instead of thirty.

What the listener experiences is in the README: "How the market plays the music", "Market mood", "Musical rules". Numbers live in the code; this document names the constant instead of repeating it.

## Where to change what

| You want to change | Open | Guarded by |
|---|---|---|
| Timbre of an instrument in one genre | `sound` in `src/music/presets/<genre>.ts` | your ears; `audioLogic.test.ts` "polyphony" |
| Rhythm, note choice, register of a genre | `drums`, `hats`, `bass`, `lead`, `arp`, `atmos` in the same file | `composer.test.ts` |
| Tempo range, swing, default key of a genre | `bpmRange`, `swing`, `tonality` in the same file | `composer.test.ts` |
| Reverb, delay, ducking, filter range of a genre | `sound.fx` in the same file | your ears |
| How a kind of voice is built (synth, drum, noise, clap, snare) | `src/audio/voices.ts` | your ears |
| Effects, sends, treble shelf, changing between presets | `src/audio/rack.ts` | your ears |
| Master chain, buses, ducking, market filter, transport | `src/audio/engine.ts`: `buildGraph`, `applyContinuous`, `duck`, `tick` | Playwright "plays audible music" |
| Fader curve, mute and solo, panning, limiter, output ceiling | `src/audio/mixer.ts` | `audioLogic.test.ts` |
| How notes are written | `src/music/composer.ts`: `create*` per phrase, `write*` per bar | `composer.test.ts` |
| Which market number drives which parameter, and how fast | `update` in `src/music/mapper.ts` | `mapper.test.ts` |
| Melody under the Mood Engine | `createHook` and `writeLead` in `src/music/composer.ts` | `composer.test.ts` |
| Chord loops, melody, bass and balance of a vibe | `VIBES` in `src/music/mood/vibes.ts` | `mood.test.ts`, `composer.test.ts` "vibes" |
| Harmony, melody and dynamics of a mood, all genres | `EXPRESSION` in `src/music/mood/profiles.ts` | `mood.test.ts` |
| Modes and chords of a mood, one genre | `mood` in the preset | `mood.test.ts` |
| Transitions between moods, voice leading, which sevenths and ninths fit a chord | `src/music/mood/harmony.ts` | `mood.test.ts` |
| How the mood colours the sound | `moodTone` in `src/music/mood/tone.ts` | `mood.test.ts` |
| When the mood changes state | `DEFAULT_MOOD_CONFIG` in `src/music/mood/engine.ts` | `mood.test.ts` |
| Tempo and velocity limits | `src/music/safety.ts` | `mapper.test.ts` |
| The broken beat and the half-time feel of drum & bass | `drums`, `bass`, `lead`, `arp` in the three presets | `composer.test.ts` "drum & bass" |
| Scales and pitch helpers | `src/music/theory.ts` | `theory.test.ts` |
| Recording, MIDI file, MIDI output, WAV | `src/recording/` | `recording.test.ts` |

Two files are called `engine.ts`: `src/audio/engine.ts` makes sound, `src/music/mood/engine.ts` decides about the emotional state.

## From trade to sound

```
MarketFeed ── snapshot, every 500 ms ──► MarketMapper.update() ── MusicParams ──► ToneEngine.setParams()
                                          └ MoodEngine.update()                            │
                                                                                           ▼
Tone transport ── every sixteenth ──► ToneEngine.tick() ──► Sequencer.advance() ──► createPhrase() / composeBar()
                                          │                                                │
                                          ▼                                                ▼
                              InstrumentRack.trigger()                                NoteEvent[]
                                          │
                                          ├► onSchedule: recording, MIDI file, MIDI output (ahead of the sound)
                                          └► onStep: display and event log (with the sound)
```

- `src/app/station.ts` connects the parts. Every control in the UI ends in one of its methods.
- The market and the audio have separate clocks. `setParams` only stores the values; the sequencer and `applyContinuous` pick them up.
- `ToneEngine` implements the `AudioEngine` interface in `src/audio/types.ts`. Tests use `src/test/fakeEngine.ts`: silent, but with the real `Sequencer`. A new method of the interface has to be added there too.

### When a change is heard

| Change | Heard |
|---|---|
| Fader, mute, solo, master volume | at once, with a short ramp |
| Tempo | next sixteenth; the mapper limits its speed |
| Filter, treble, reverb, panning, fading of a stale coin | next beat, gliding over one beat (`applyContinuous`) |
| Density, note velocities, silence of a stale instrument (`presence` below 0.05) | next bar |
| Preset, key, scale | next bar, with a fresh phrase |
| Vibe, Mood Engine on or off | next bar: the phrase is written again from there and continues the harmony before it (`Sequencer.nextPhrase`) |
| New hook | next bar, only the melody (`withNewMelody`) |
| Pattern choices (`level`, `direction`, `colorLevel`), tension, mood | next 4-bar phrase |

A preset loaded during playback waits in `pending` with its sounds already built. At the bar line the old rack fades out, rings for `TAIL_SEC` and is disposed.

## Audio graph

```
InstrumentRack (one per preset)
  drums ──────────────────────────────► bus ─► strip
  bass, lead, arp, atmos ─► treble shelf ─► bus ─► strip

ToneEngine (permanent)
  strip = pan → fader → presence
  strip of perc, hats ────────────────────────────────► gate
  strip of the others ─► duck ─► market filter ───────► gate
  every strip ─► sends ─► reverb → damping  (in rack) ─► gate
                       └► ping-pong delay   (in rack) ─► gate

  gate → glue compressor → limiter → soft clip ─┬► master volume → speakers
                                                └► recorder, spectrum, waveform
```

- **Two owners.** `ToneEngine` owns the strips, the buses and the master chain. They are created on the first Play and stay. `InstrumentRack` owns everything that belongs to a preset, including the reverb and the delay, and is replaced with it.
- **Sends** are taken after the fader and after `presence`, so mute also silences the effects. They bypass ducking and the market filter: closing the filter does not darken the reverb, `damping` does.
- **Drums** bypass ducking and the market filter.
- **Ducking** is triggered by every kick, unless the percussion channel is silent.
- **The recorder** sits before the master volume.

## Data

All types are in `src/music/types.ts`, with comments. The essentials:

- `MusicParams`: `bpm`, `density`, `filter`, `tension`, `stereo`, one `InstrumentDrive` per channel, and `mood` (null while the Mood Engine is off).
- `InstrumentDrive`: `energy`, `bias` and `color` are continuous. `level` (0..4), `direction` (−1, 0, 1) and `colorLevel` (0..2) are the same values in steps, with hysteresis and a minimum time (`HOLD_MS`). Patterns use the steps, velocities the continuous values.
- `NoteEvent`: instrument, step 0..15, MIDI pitch, velocity 0..1, length in sixteenths, optional `drum` and `ratchet`. Steps are straight; swing is added on output.

### Channels

| Channel | Source | `level` | `direction` | `colorLevel` |
|---|---|---|---|---|
| `perc` | HYPE | number of hits, backbeat from `clapFromLevel` (0 = always), length of rolls | 1 adds syncopated kicks | fills |
| `hats` | DOGE | grid, rolls from level 3 | −1 moves accents to the downbeat | open hats from 1, stronger accents |
| `bass` | BTC | rhythm, more daring intervals (Mood Engine on: what the vibe allows, `bassPool`) | line rises or falls | 2 adds an octave jump |
| `lead` | ETH | notes per two-bar motif | contour | melodic range |
| `arp` | SOL | gate grid | up, up-down, down | octaves |
| `atmos` | whole market | number of stabs; pads ignore it | – | – |

`density` thins out hats, percussion, bass and arpeggio through fixed thresholds (`densityGate`). It does not thin out the lead. `tensionLevel` makes chords richer, and picks the progression while the Mood Engine is off. A genre with `richness` has sevenths and ninths at every tension.

Extra kicks (`kickGhost`) and quiet snares (`snareGhost`) follow the continuous `energy` of `perc` and `density`, not the level.

### Mood Engine on or off

With it on, `planHarmony` chooses mode, chords and voicings per phrase, `EXPRESSION` shapes melody and dynamics, `moodTone` the timbre, and Energy takes a share of density and pattern levels and sets the tempo. The genre decides how far this goes (`mood.expression`). Drums and sounds always come from the preset.

The **vibe** is a setting of the Mood Engine that travels like `followMode`: `MoodSettings` → `MoodParams` → `PhraseHarmony.vibe`. While a phrase plays, read it from the phrase, not from the parameters, because those may already hold the next one. Pop has no values of its own and leaves everything as the genre and `EXPRESSION` say. A vibe can shift the level of a pattern; always go through `playedLevel` and `leadNoteCount`, so that labels and log agree with the music.

With it on, the random streams are keyed by section instead of phrase, so bass, arpeggio and drums return with the same pattern for 16 bars. The lead has a second stream for the third phrase (A A B A), except in Neutral, and one per phrase in Weird. New hook adds a counter to its seed (`ComposeContext.hook`). `createHook` always draws all notes of the hook and then plays the most important ones, so `level` never changes the tune. Keep the number of `rng` calls there independent of the market.

With it off, the output must be note for note what it was before the engine existed. A test checks this with a fingerprint per preset.

## What breaks easily

1. **The fingerprint test** ("leaves every preset exactly as it was while the engine is off" in `composer.test.ts`) covers every pattern value of a preset and every random draw. An additional `rng` call shifts all later draws of that instrument in the phrase. If the test fails, first ask whether the change was meant to affect the music without the Mood Engine. Only then update the number. `sound` is not covered.
2. **The event log and the labels must state what the music does.** Decisions that both the composer and the log need (fills, open hats, ranges, octaves, progressions) are shared functions in `src/music/derive.ts`. Change them there, not in one place only.
3. **Swing and ratchets are applied in three places:** `ToneEngine.tick` with `InstrumentRack.trigger`, `MidiTake.add` and `MidiOutput.send`. Change all three, or audio and MIDI drift apart.
4. **Polyphony.** `polyphony: 1` plays single notes only; chords (`atmos`, or `lead` with `harmony` above 0) need more. A longer `release` needs more voices, because Tone.js drops notes beyond the limit. The "polyphony" tests calculate the need.
5. **Every note belongs to the mode of its bar,** also while it rings. Build pitches with `degreeToMidi`. Pads are planned across bars; other notes are shortened in `composeBar`.
6. **No Tone.js node before the first Play.** Browsers block audio until a click, and `play()` creates the context. Create nodes in `buildGraph` or in the rack.
7. **Every node of a rack needs `dispose`.** Add it to `effects`, `sends` or `shelves`, or return it from a voice through `chain`. Otherwise each change of preset leaks it.
8. **Times.** Inside `tick`, schedule with the `time` it receives. For changes from the UI use `Tone.immediate()`.
9. **Glide, don't jump.** Set continuous parameters with a ramp, or they click.
10. **Fast genres turn to mush easily.** Above 160 BPM keep bass, lead and arpeggio on even steps, so they move at half the speed of the drums. Hold the chords of simple loops for two bars and let pads speak within a third of a second. The "drum & bass" tests check the steps and the loops.
11. **Detuned voices have a weak, uneven low end,** because their fundamentals cancel each other at the start of a note and drift afterwards. Give such a bass a `sub`: a pure sine that takes over the lows.
12. **Chance** comes only from the seeded streams in `src/lib/rng.ts`, so the same market always gives the same music.

`engine.ts`, `rack.ts` and `voices.ts` in `src/audio/` have no unit tests, because the test environment has no Web Audio. Passing tests say nothing about how they sound.

## Recipes

**A new setting for a synth voice.** Add an optional field to `SynthVoiceSpec` in `src/music/presets/types.ts`, use it in `createSynthVoice`, set it in the presets that want it. Without the field the voice must sound as before. For a movement in time with the track, follow `wobble`: the voice returns `modulate`, which runs on every sixteenth and schedules the movement from there. A free-running LFO would drift away from the bar.

**A new effect.** If its settings belong to the genre, build it in the constructor of `InstrumentRack` with settings in `FxSpec`, and add it to `effects`. If there is one for all genres, build it in `buildGraph`.

**A new sound parameter that follows mood or energy.** Add it to `MoodTone`, calculate it in `moodTone`, give it a neutral value in `plainTone`, and apply it in `InstrumentRack.setTone` or `ToneEngine.applyContinuous`.

**A new genre.** Copy a preset file, add the ID to `PresetId` and the preset to `PRESETS` in `src/music/presets/index.ts`. Give every state in `mood.modes` a seven-note scale that shares a chord with its neighbours, and three chord loops that start on the tonic, end elsewhere and avoid diminished and augmented chords. `BPM_ABSOLUTE_MAX` must allow its tempo. The tests with the list of presets and the fingerprints need the new entry, and the README its tables. The genre dial sorts itself by tempo, but the number of its columns and its width on phones are fixed in `src/ui/StationDial.tsx`.

**A new vibe.** Add the ID to `VIBE_IDS` and an entry to `VIBES`. The loops need every `ModeId`, start on the tonic, end elsewhere and avoid diminished chords. If a melody or a bass needs more than the existing fields, extend `VibeMelody` or `BassRole`. The knob in `src/ui/VibeDial.tsx` places its positions by itself; check that the labels still fit on a phone.

**A new drum sound.** Extend `DrumSound`, `DRUM_MIDI`, `DrumKitSpec` and `drums` in the rack. The type checker finds the other tables, but not `DRUM_ROWS` in `src/ui/PatternLane.tsx`. If only some genres have the sound, make it optional in `DrumKitSpec`, as `clap` and `snare` are: the rack skips what is missing, and a test checks that every drum a preset plays has a sound.

**A new channel.** Add it to `INSTRUMENTS` and run `npm run typecheck`: most tables are complete records, so it lists the missing entries. Check by hand the routing to `gate` or `duck` in `buildGraph`, the bus loops in the rack, `MELODIC` in the mapper and the layout of the UI.

## Checking a change

```sh
npx vitest run src/audio src/music src/recording
npm run lint && npm run typecheck
```

To hear it, run `npm run dev` and open `/#studio`:

- **Simulation** has market situations that always unfold in the same way, and **Set by hand** for Mood and Energy. That is the quickest way to hear all states of a genre.
- Solo a channel to judge one instrument.
- Switch the Mood Engine off to hear the plain preset.
- Record before and after and compare the WAV files. The seed depends on the prices when Play is pressed, so two takes have different notes: compare sound and level, not the melody.

Volumes in presets are in dB and nothing evens them out, so compare the loudness of a changed genre with the others. The limiter hides a mix that is too hot: it gets denser instead of louder. In a medium market, recordings lie between −19 LUFS (Ambient) and −14 LUFS (Dark Techno, Neurofunk).
