# Crypto FM

A radio in the browser: live trades of five coins become generative music. React 19, TypeScript, Zustand, Tone.js, Tailwind, Vite. No backend, except an optional listener counter in `server/`.

## Where to start

Read only what the task needs. Each entry names the place that explains the rest.

| Task | Start with |
|---|---|
| Sound, music, genres, mixer, recording, MIDI | `docs/audio-engine.md`: its first table leads to the file and function to change |
| Exchange connections, trades, order books | README "Market data", then `src/market/providers/` and `src/market/normalize/` |
| How Mood and Energy are calculated | README "Market mood", then `src/market/sentiment/config.ts` |
| Interface | `src/ui/`. It reads `src/store/station.ts` and calls methods of `src/app/station.ts`, nothing else |
| Sponsors | README "Sponsors", then `src/ui/sponsors.ts` |
| Listener counter | README "Listener counter", then `server/` |

README "Architecture" has the overall picture and the meaning of the colours.

## Commands

- `npm run dev`: development server
- `npm run lint`, `npm run typecheck`, `npm test`: run all three before finishing a change
- `npx vitest run src/audio src/music src/recording`: only the tests for sound and music
- `npm run test:e2e`: Playwright. It cannot start while `npm run dev` is running in the same folder. Don't stop a server you didn't start; run the tests in a copy of the project instead.

## Rules

- A push to `main` publishes the site. The workflow runs lint, type check, unit tests and build, but not Playwright.
- `src/music/` stays free of audio, clocks and `Math.random`. `src/market/` knows nothing about music.
- Code, comments and documentation are in English.
- Keep the README and `docs/audio-engine.md` true. If a change makes them wrong, correct them in the same change. If you find something outdated that you did not cause, correct it too instead of only reporting it.
