# V.E.C.T.O.R. Maritime: instrukcje dla agentów

Triage statków nad kablami i rurociągami na dnie Bałtyku (CASSINI Hackathon, Warszawa 2026, wyzwanie #3).
Zanim zaczniesz: [README.md](README.md) (uruchomienie, źródła), [docs/VECTOR_MARITIME_zarys.md](docs/VECTOR_MARITIME_zarys.md) (pełny zarys, architektura, kontrakt danych), [docs/SCORING.md](docs/SCORING.md) (silnik wyniku), [docs/VALIDATION_REPORT.md](docs/VALIDATION_REPORT.md) (ostatnia walidacja).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Blok powyżej zarządza `next dev`: nie edytuj go ręcznie, tylko commituj, gdy się zmieni.

## Komendy

```bash
npm run dev              # http://localhost:3000
npm run typecheck        # tsc --noEmit; jedyna automatyczna kontrola, testów jeszcze nie ma
npm run build            # statyczny eksport do out/
npm run build:offline    # NEXT_PUBLIC_OFFLINE=1, zero zapytań do internetu (najpierw npm run data:basemap)
npm run data:mock        # fikcyjne statki + manifest.json
npm run data:manifest    # przelicza public/data/manifest.json (sumy sha256)
```

Skrypty Pythona w `scripts/` (`fetch_seabed_data.py`, `fetch_traps.py`, `sentinel1_search.py`, `fetch_sea_state.py`, `fetch_basemap.py`) potrzebują sieci, a część kluczy (Copernicus). Nie uruchamiaj ich bez potrzeby: wynik w `public/data/` jest commitowany. Po zmianie danych odpal `npm run data:manifest`.

Przed oddaniem zmiany w TS/TSX: `npm run typecheck`, a przy zmianach w UI też `npm run build`.

## Architektura w skrócie

- **Zero backendu.** `output: "export"` w [next.config.ts](next.config.ts). Żadnych route handlerów, server actions, middleware ani `fetch` po stronie serwera. Ten sam build ma działać na Vercelu i z dysku w sieci klienta.
- **Wszystko po stronie klienta.** [app/page.tsx](app/page.tsx) ładuje `components/Root.tsx` przez `dynamic(..., { ssr: false })` (Leaflet potrzebuje `window`). Komponenty mają `"use client"`.
- **Kontrakt danych.** Format plików w `public/data/` opisuje [lib/data/contract.ts](lib/data/contract.ts) (snake_case, czasy ISO 8601 UTC z `Z`, WGS84, węzły, stopnie). Zmiana niekompatybilna wstecz = podbicie `SCHEMA_VERSION`, mock i pipeline muszą produkować ten sam format.
- **Jedyny punkt odczytu.** UI czyta `public/data/` wyłącznie przez [lib/data/snapshot.ts](lib/data/snapshot.ts), który zamienia format plików na typy z [lib/types.ts](lib/types.ts). Komponenty nie robią własnych `fetch` do danych.
- **Wynik naukowy jest zamrożony w pipeline.** Cable Risk Score przychodzi gotowy z plików; UI go nie przelicza ani nie modyfikuje. W przeglądarce liczy się tylko wynik operacyjny (Response Fit).
- **Czas = chwila snapshotu.** Każde „teraz” w UI to `snapshot.t`, nigdy `Date.now()`. Nie ma trybu „live”; w nagłówku zawsze „Snapshot z …”.
- **Kable mają jedno źródło prawdy:** rejestr [config/assets.json](config/assets.json), z którego `fetch_seabed_data.py` buduje `public/data/assets.json`. Okna czasowe incydentów: [config/windows.json](config/windows.json).
- **Offline.** Kod zależny od sieci (podkłady online, zewnętrzne kafle) musi mieć ścieżkę dla `NEXT_PUBLIC_OFFLINE=1`; wzór w [lib/basemap.ts](lib/basemap.ts).

## Zasady projektu

- **Język aplikacji: angielski, w 100%.** Etykiety UI, teksty zapisywane do `public/data/` (uzasadnienia, blind spots, opisy incydentów), ostrzeżenia, formaty liczb (kropka dziesiętna) i dat. Pułapki (`traps`) w UI nazywamy „Normal-traffic zones”. Etykiety trzymaj w [lib/labels.ts](lib/labels.ts).
- **Komentarze w kodzie i dokumentacja w `docs/` oraz README: po polsku**, z polskimi znakami.
- **Każde nowe źródło** (dane, API, podkład, font, biblioteka) dopisz w tej samej zmianie do sekcji „Źródła” w README.md: link, do czego, który skrypt, licencja. Licencje niekomercyjne (TeleGeography, EOX) oznaczaj wprost.
- **Uczciwość danych.** Dane statków są obecnie fikcyjne (`synthetic: true` w manifeście, `scripts/mock/build_mock.ts`). Nie przedstawiaj ich jako prawdziwych. Cechy mają pochodzenie (`FeatureBasis`: `real` / `reconstructed` / `synthetic` / `missing`); brak danych to `missing`, a nie zero.
- **`scoring_config.json` jest pre-rejestrowany.** Gdy ma `frozen: true`, nie zmieniaj progów; zmiana wymaga nowej wersji i ponownej walidacji.
- **Nie commituj** nagrań AIS (`data/ais/`), cache (`data/cache/`, `data/derived/`), kafli offline (`public/basemap/tiles/`) ani kluczy (`.env*.local`).

## Mapa repo

| Ścieżka | Co tam jest |
| --- | --- |
| `app/` | layout, strona, `globals.css` (Tailwind 4) |
| `components/` | `MapView` (Leaflet), `Sidebar` (triage), `ShipPanel`, `IncidentPanel`, `Timeline`, `SnapshotContext` |
| `lib/data/` | kontrakt, wczytywanie snapshotu, infrastruktura dna (`seabed.ts`), kontekst (pułapki, przeloty SAR) |
| `lib/` | typy aplikacji, etykiety, geometria, czas, dekodowanie śladów, bandery, podkłady |
| `config/` | rejestr kabli i okna czasowe (wejście dla skryptów) |
| `scripts/` | pipeline w Pythonie, mock w TS (`scripts/mock/`), rejestrator AIS (`scripts/ais/`) |
| `public/data/` | wygenerowane, commitowane pliki kontraktu i `manifest.json` |
| `public/basemap/`, `public/fonts/` | podkład offline, fonty lokalne |
