# V.E.C.T.O.R. Maritime: instructions for agents

Triage of vessels operating over subsea cables and pipelines in the Baltic Sea (CASSINI Hackathon, Warsaw 2026, challenge #3).
Before you start: [README.md](README.md) (setup, sources), [docs/VECTOR_MARITIME_zarys.md](docs/VECTOR_MARITIME_zarys.md) (full outline, architecture, data contract), [docs/SCORING.md](docs/SCORING.md) (scoring engine), [docs/VALIDATION_REPORT.md](docs/VALIDATION_REPORT.md) (latest validation). Documents in `docs/` are in Polish.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

The block above is managed by `next dev`: do not edit it by hand, just commit it when it changes.

## Commands

```bash
npm run dev              # http://localhost:3000
npm run typecheck        # tsc --noEmit
npm test                 # Vitest: data contract validation (lib/data/validate.ts)
npm run build            # static export to out/
npm run build:offline    # NEXT_PUBLIC_OFFLINE=1, zero requests to the internet (run npm run data:basemap first)
npm run data:mock        # synthetic vessels for tests/UI dev only (overwrites alerts_deck.json, tracks/snapshot.json) + manifest.json
npm run data:manifest    # recomputes public/data/manifest.json (sha256 checksums)
```

The Python scripts in `scripts/` (`fetch_seabed_data.py`, `fetch_traps.py`, `sentinel1_search.py`, `fetch_sea_state.py`, `fetch_basemap.py`) need network access, and some need keys (Copernicus). Do not run them unless necessary: their output in `public/data/` is committed. After changing data, run `npm run data:manifest`.

Before handing off a TS/TSX change: `npm run typecheck` and `npm test`; for UI changes also `npm run build`.

## Architecture in brief

- **No backend.** `output: "export"` in [next.config.ts](next.config.ts). No route handlers, server actions, middleware or server-side `fetch`. The same build must work on Vercel and from a disk on the client's network.
- **Everything client-side.** [app/page.tsx](app/page.tsx) loads `components/Root.tsx` via `dynamic(..., { ssr: false })` (Leaflet needs `window`). Components use `"use client"`.
- **Data contract.** The file format in `public/data/` is defined in [lib/data/contract.ts](lib/data/contract.ts) (snake_case, ISO 8601 UTC times with `Z`, WGS84, knots, degrees). A backward-incompatible change = bump `SCHEMA_VERSION`; the mock and the pipeline must produce the same format.
- **Single read path.** The UI reads `public/data/` only through [lib/data/snapshot.ts](lib/data/snapshot.ts), which maps the file format to the types in [lib/types.ts](lib/types.ts). Components do not `fetch` data on their own.
- **The scientific score is frozen in the pipeline.** The Cable Risk Score arrives precomputed in the files; the UI neither recomputes nor modifies it. The operational score (Response Fit, `lib/response/`) is browser-side code but is deliberately not shown in the demo UI; keep the UI to the single cable-operator triage use case.
- **Time = the snapshot moment.** Every "now" in the UI is `snapshot.t`, never `Date.now()`. There is no "live" mode; the header always says "Snapshot from …".
- **Cables have a single source of truth:** the registry [config/assets.json](config/assets.json), from which `fetch_seabed_data.py` builds `public/data/assets.json`. Incident time windows: [config/windows.json](config/windows.json).
- **Offline.** Network-dependent code (online basemaps, external tiles) must have a path for `NEXT_PUBLIC_OFFLINE=1`; see [lib/basemap.ts](lib/basemap.ts) for the pattern.

## Project rules

- **App language: English, 100%.** UI labels, text written to `public/data/` (rationales, blind spots, incident descriptions), warnings, number formats (decimal point) and dates. Traps (`traps`) are called "Normal-traffic zones" in the UI. Keep labels in [lib/labels.ts](lib/labels.ts).
- **README.md, AGENTS.md and CLAUDE.md: in English.** Code comments and documentation in `docs/`: in Polish, with proper Polish diacritics.
- **Every new source** (data, API, basemap, font, library) must be added in the same change to the "Sources" section of README.md: link, what it is used for, which script, license. Mark non-commercial licenses (TeleGeography, EOX) explicitly.
- **Data honesty.** Vessels in `public/data/` are real: an aisstream.io AIS snapshot of 29.11.2026, 02:00–06:59 UTC, built by `scripts/ais/build_snapshot.py` (`synthetic: false` in the manifest). Benchmark tracks (Eagle S, Yi Peng 3, NewNew Polar Bear) are reconstructed from public reporting (`reconstructed: true`), not recorded. The mock (`scripts/mock/build_mock.ts`, `npm run data:mock`) is for tests and UI development only; do not commit its output over the real snapshot, and never present synthetic or reconstructed data as recorded. Features carry provenance (`FeatureBasis`: `real` / `reconstructed` / `synthetic` / `missing`); missing data is `missing`, not zero.
- **`scoring_config.json` is pre-registered.** When it has `frozen: true`, do not change thresholds; a change requires a new version and re-validation. `config/scoring_config.json` stays v1.0 (pre-registered, unchanged); the app uses v1.1 from `config/scoring_config_v1.1.json` (also frozen; the active path is `CONFIG_PATH` in `scripts/scoring/__init__.py`). A new version = a new file, committed before its validation runs (`run_validation.py` refuses uncommitted configs).
- **Do not commit** AIS recordings (`data/ais/`), caches (`data/cache/`, `data/derived/`), offline tiles (`public/basemap/tiles/`) or keys (`.env*.local`).

## Repo map

| Path | Contents |
| --- | --- |
| `app/` | layout, page, `globals.css` (Tailwind 4) |
| `components/` | `MapView` (Leaflet), `Header` (snapshot + Triage/Forensics toggle), `Sidebar` (triage + protected-asset picker; the demo starts on `DEFAULT_ASSET` in `lib/mission.ts`), `ShipPanel`, `ForensicsPanel`, `IncidentPanel`, `Timeline`, `Limitations` (`/limitations`), `SnapshotContext` |
| `lib/data/` | contract, snapshot loading, seabed infrastructure (`seabed.ts`), context (normal-traffic zones, SAR passes) |
| `lib/` | app types, labels, geometry, time, track decoding, flags, basemaps |
| `config/` | cable registry and time windows (input for scripts); `response_units.json` = assumed Response Fit unit parameters (imported by the UI at build time); `workspaces.json` = example client workspaces (`?ws=`, UI-only scoping in `lib/workspace.ts`, no login) |
| `lib/response/` | Response Fit (pure, tested, not wired into the demo UI): never reads or changes the Cable Risk Score |
| `lib/forensics/` | Cable Cut Forensics: buffer crossings, ranking by precomputed pipeline episodes, evidence report |
| `lib/mission.ts` | mission state in URL query params |
| `scripts/` | Python pipeline, TS mock (`scripts/mock/`), AIS recorder (`scripts/ais/`) |
| `public/data/` | generated, committed contract files and `manifest.json` |
| `public/basemap/`, `public/fonts/` | offline basemap, local fonts |
