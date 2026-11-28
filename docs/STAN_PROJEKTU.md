# Stan projektu V.E.C.T.O.R. Maritime (28.11.2026)

Gałąź `snapshot-kontrakt-offline`, 6 commitów od szkieletu do README.

Projekt jest mniej więcej w połowie. Działa szkielet aplikacji na fikcyjnych danych statków, a prawdziwe dane o dnie i otoczeniu są już pobrane. Rdzenia analitycznego (wykrywanie ciągnięcia kotwicy, Cable Risk Score, walidacja) jeszcze nie ma.

## Zrobione i zacommitowane

**1. Aplikacja (Next.js 16, React 19, Tailwind, Leaflet), statyczny eksport bez backendu**
- Mapa taktyczna Bałtyku (`components/MapView.tsx`) z kablami, rurociągami i kilkoma podkładami: Batymetria, Grafit, Wektor, Sentinel-2.
- Pasek boczny „Triage · alerty” (`components/Sidebar.tsx`) i panel statku (`components/ShipPanel.tsx`) z decyzjami DISPATCH (eksport GeoJSON), DEFER i FALSE ALARM.
- Panel incydentu i oś czasu (`components/IncidentPanel.tsx`, `components/Timeline.tsx`). Nie ma trybu „live”, koniec osi czasu to zawsze chwila snapshotu.
- Build offline (`npm run build:offline`) z lokalnym podkładem: kontur lądu z Natural Earth i kafle batymetrii EMODnet.

**2. Kontrakt danych i snapshot**
- Kontrakt danych w `lib/data/contract.ts`, wczytywanie snapshotu w `lib/data/snapshot.ts`.
- `public/data/manifest.json` zbiera sumy sha256 plików, commit, czas snapshotu i flagę `synthetic: true`.
- Kable mają jedno źródło prawdy: rejestr `config/assets.json`, z którego powstaje `assets.json`.

**3. Dane o dnie** (`scripts/fetch_seabed_data.py`)
- 613 obiektów w `cables.geojson`, z EMODnet (BSH-CONTIS), HELCOM (pozwolenia w wodach PL), OSM (Estlink 2) i TeleGeography (C-Lion1, BCS, NordBalt; licencja tylko niekomercyjna).
- Batymetria EMODnet: kafle DTM i trzy wycinki obszarów: centralny Bałtyk, Zatoka Fińska, Zatoka Gdańska.

**4. Mock statków** (`scripts/mock/build_mock.ts`)
- 66 fikcyjnych statków w `alerts_deck.json` i trasy w `tracks/snapshot.json`.
- Trasy są zakotwiczone w prawdziwej geometrii kabli.

**5. Rejestrator AIS** (`scripts/ais/`)
- Nagrywa strumień z aisstream.io do plików JSONL kompresowanych co godzinę i sam się ponownie łączy.
- Jest gotowa usługa systemd i instalator na Raspberry Pi.

**6. Dokumentacja**
- Pełny zarys projektu: `docs/VECTOR_MARITIME_zarys.md`.
- `README.md` z instrukcją uruchomienia i tabelą źródeł z linkami i licencjami.

## Zrobione, ale jeszcze nie zacommitowane

- **Pułapki** (`scripts/fetch_traps.py`): 1365 obiektów w `traps.geojson`. Są to kotwicowiska (514), systemy rozgraniczenia ruchu (377), tory wodne (216), podejścia do portów (235), farmy wiatrowe (20) i platformy (3).
- **Przeloty Sentinel-1** (`scripts/sentinel1_search.py`): `sar_passes.json` z przelotami w 5 oknach z `config/windows.json`:

  | Okno | Przeloty |
  |---|---|
  | Eagle S | 8 |
  | Yi Peng 3 | 15 |
  | NewNew Polar Bear | 5 |
  | demo Zatoka Fińska | 4 |
  | demo Zatoka Gdańska | 6 |

- **Stan morza** (`scripts/fetch_sea_state.py`): `sea_state.json` z Copernicus Marine dla tych samych okien.
- **Poprawka rejestratora AIS**: status pokazuje teraz, od kiedy trwa połączenie i kiedy wystąpił ostatni błąd.

Te pliki są już w manifeście, ale **UI jeszcze ich nie używa**. Pułapki, stan morza i nowe przeloty SAR nie pojawiają się na mapie ani na kartach. Przeloty SAR w aplikacji to wciąż 2 przykładowe z mocka.

## Do zrobienia (według planu z zarysu)

1. Trasy benchmarków odtworzone z raportów prasowych (Eagle S, Yi Peng 3, NewNew Polar Bear), z flagą `reconstructed`.
2. Cechy kotwicy i Cable Risk Score, a potem zamrożenie `scoring_config.json` przed walidacją. Teraz ma wersję `0.1.0-mock` i `frozen: false`.
3. Wykrywanie ech na scenach Sentinel-1 (CFAR) i dopasowanie ich do AIS. Na razie jest tylko wyszukiwanie przelotów.
4. Walidacja na benchmarkach i pułapkach (`validation_report.json`) oraz siatka ryzyka `scan_grid.bin` do mapy ciepła.
5. Response Fit i konfigurator misji w przeglądarce.
6. Tryb śledczy z powtórką Eagle S.
7. Ekran „Limitations & Future Scaling”.
8. Pitch i próba na czas (3 minuty).
9. Snapshot z prawdziwego nagrania AIS. W repo nie ma jeszcze nagranych danych.
10. Godziny awarii w `config/windows.json` są oznaczone `TODO_VERIFY` i trzeba je sprawdzić przed walidacją.

## Najbliższe kroki

Zacommitować pułapki, przeloty SAR i stan morza, a potem pokazać je w UI. Dzięki temu mapa i karty alertów będą korzystać z prawdziwego kontekstu, zanim powstanie scoring.
