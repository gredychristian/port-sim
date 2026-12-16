# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Cara kerja

- Selalu baca docs/architecture.md sebelum mengerjakan tugas.
- Jawab dalam bahasa Indonesia, singkat dan ramah pemula.

## Project

Browser-based container terminal simulation game (TypeScript strict, Vite, Three.js, React, Zustand, Comlink). Deployed to GitHub Pages at `https://gredychristian.github.io/port-sim/`.

`docs/architecture.md` (in Indonesian) is the authoritative technical spec: protocol shapes, data schemas, save format, tick loop, and the week-1 task list (section 14). Read the relevant section before implementing a system. Game rules come from a separate GDD (not in the repo); on rule conflicts the GDD wins, on code-structure conflicts `architecture.md` wins. Project docs, README, and user-facing lint messages are in Indonesian.

Current state: scaffold only. Most files under `src/` are placeholders marked `Placeholder: filled in Task N`, which points to the matching task in `architecture.md` section 14.

## Commands

```bash
npm run dev       # Vite dev server (http://localhost:5173)
npm test          # vitest run (all tests)
npx vitest run src/sim/clock.test.ts   # single file
npx vitest run -t "test name"          # single test by name
npm run lint      # ESLint, includes folder import-boundary rules
npm run build     # tsc -b && vite build -> dist/
npm run format    # Prettier (single quotes, semicolons, trailing commas, width 100)
```

Requires Node 20+. CI (`.github/workflows/deploy.yml`) runs `npm ci`, `npm test`, `npm run build` on push to `main` and deploys to Pages. It does not run lint, so run `npm run lint` locally.

Tests: `src/**/*.test.ts` (unit tests next to the file under test) and `tests/**/*.test.ts` (cross-system). Vitest uses the `node` environment, so sim code must be testable without a browser.

## Architecture

Two threads:

- **Sim (Web Worker, `src/sim/`)** owns all game state and rules. Fixed step `SIM_DT = 1` game second; 1x speed = 60 steps per real second (speeds 0/1/5/10). Loop ticks every 50 ms, runs owed steps (capped by `MAX_STEPS_PER_TICK`), then sends a Snapshot.
- **Main thread** draws and forwards input. `render/` (Three.js) interpolates between the last two snapshots. `ui/` (React + Zustand) shows HUD/panels and sends Commands. `audio/` maps `SimEvent`s to sound slots.

Message flow, all via Comlink through `src/bridge/simClient.ts`:
- `Command` (main to worker): discriminated union, applied at the start of the next sim step.
- `Snapshot` (worker to main, ~20 Hz): movers packed in a transferable `Float32Array` (6 floats per object: id, kind, x, z, heading, extra). Containers are sent as `containerChanges` deltas only; the full set comes once via `getFullState()` on start/load.
- `SimEvent`: carried inside snapshots, used for notifications and sound.

The order of system calls in the sim `step()` is fixed and documented in `architecture.md` section 6. Do not reorder it; order affects results.

### Import boundaries (enforced by ESLint `no-restricted-imports` in `eslint.config.js`)

| Folder | May import |
|---|---|
| `shared/` | only `shared/` (no Three.js, React, DOM) |
| `sim/` | `shared/`, `data/` |
| `render/` | `shared/`, `bridge/`, `three` |
| `ui/` | `shared/`, `bridge/`, `react`, `zustand` |
| `bridge/` | `shared/`, `comlink`; the worker is created via `new Worker(new URL('../sim/worker.ts', import.meta.url), { type: 'module' })`, never imported |
| `audio/` | `shared/`, `bridge/` |

`platform/` wraps file save/open (browser now, Tauri later). Build-preview geometry uses `shared/geometry.ts` on the main thread for instant feedback, but the sim makes the final decision.

### Code rules

- `sim/` must not use `document`, `window`, Three.js, React, or `Math.random()`. All randomness goes through seeded `sim/rng.ts`; its state is saved so loaded games replay identically. ESLint enforces this.
- SI units everywhere in code (meters, seconds, m/s, tons; money as integers). Convert only in `shared/units.ts`, when reading JSON or displaying.
- Coordinates: 1 Three.js unit = 1 m. Origin is the SW corner of a 10 x 10 km map; `x` east, `z` south (play area `z` from -10000 to 0), `y` up. Sim uses `Vec2 = { x, z }`. Angles in radians, 0 = east, counter-clockwise seen from above.
- `gameTime` is an integer of game seconds, not a `Date`. Start date lives in `rules.json`.
- Object IDs come from the single counter `world.nextId`.
- Game numbers (specs, rates, rule thresholds) live in `src/data/*.json`, never hard-coded. Each JSON file has a `"version"` field, unit suffixes in field names (`lengthM`, `speedKn`), and a matching type in `shared/types.ts`.
- Every new system in `sim/systems/` needs at least one Vitest test.
- Save format: any change to its shape bumps `version` and adds a migration in `sim/save/migrations.ts` (`migrations[n]` converts n to n+1). Save stores data only; road graph, route caches, and meshes are rebuilt on load. Required test: save, load, save produces identical JSON.
- Asset URLs: `assets/` is Vite's `publicDir` (`assets/models/hmc.glb` is served at `models/hmc.glb`). Production `base` is `/port-sim/`, so build URLs with `import.meta.env.BASE_URL`, not a leading `/`.
- Containers are boxes in an `InstancedMesh`, not `.glb` models. Models are `.glb`, 1 unit = 1 m, Y up, pivot at bottom center, moving parts named by mesh (`boom`, `spreader`, `body`).

## Git workflow

- Jangan pernah commit, push, atau membuat branch. User melakukan version control sendiri lewat GitHub Desktop, langsung ke main.
- Setelah selesai tugas: jalankan npm run lint, npm test, npm run build, lalu sarankan pesan commit (Conventional Commits).

## Licensing

Code is GPL-3.0. `assets/` is CC BY-NC 4.0. Third-party attributions (OSM, GEBCO, audio) go in `CREDITS.md`. Equipment uses parody brand names; the real reference model goes only in the `refModel` field.
