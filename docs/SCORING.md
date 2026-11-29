# Silnik Cable Risk Score (`scripts/scoring/`)

Zamrożony wynik naukowy z zarysu (sekcje 4.3, 4.4, 4.7, 4.8, 5). Liczy go Python, UI go tylko wyświetla.

## Uruchomienie

```bash
python3 scripts/scoring/run_scoring.py --dry-run   # statystyki bez zapisu
python3 scripts/scoring/run_scoring.py             # dopisuje wynik do public/data/alerts_deck.json
python3 scripts/build_manifest.py                  # potem zawsze manifest
python3 -m unittest discover -s tests/scoring -t . # testy (syntetyczne ślady, bez sieci)
```

Kolejność dla danych przykładowych: `npm run data:mock` → `run_scoring.py` → `build_manifest.py`.
Uwaga: samo `npm run data:mock` nadpisuje karty wynikiem z mocka, więc po nim trzeba ponownie uruchomić `run_scoring.py`.

Głębokość pochodzi z `data/derived/dtm_*.tif` (EMODnet, robi je `fetch_seabed_data.py`, nie są commitowane).
Kafle wzdłuż wszystkich tras z rejestru: `fetch_seabed_data.py --stage bathy --region registry` (`data/derived/dtm_registry_*.tif`). Bez nich `anchor_reach` dostaje wartość neutralną, a cecha 3 ma `null_reason = depth_missing`.

## Konfiguracja i pre-rejestracja

- Źródło progów: aktywny config `config/scoring_config_v1.1.json` (`CONFIG_PATH` w `scripts/scoring/__init__.py`). `run_scoring.py` kopiuje go bajt w bajt do `public/data/scoring_config.json` (ten plik czyta UI i `build_mock.ts`).
- Każdy parametr ma wpis w `rationale` z tagiem `sourced` (z URL) albo `assumption`. Brak wpisu = `run_scoring.py` kończy się błędem, a test `test_every_parameter_has_rationale` nie przechodzi.
- `build_manifest.py` szuka w `config/scoring_config*.json` pliku, którego kopią jest `public/data/scoring_config.json`, bierze z niego `committed_in` (pole `source_file`) i ostrzega, gdy kopia w `public/data/` się różni.
- Ślady benchmarków (plik z „benchmark” w nazwie albo w kluczach) `run_scoring.py` odrzuca, dopóki `frozen` nie jest `true`.

## Wersje configu: v1.0 i v1.1

- `config/scoring_config.json` = **v1.0.0**, pre-rejestracja, bez zmian. Ocena nim: `--config config/scoring_config.json`.
- `config/scoring_config_v1.1.json` = **v1.1.0**, zamrożony 29.11.2026 przed własną walidacją (commit `5e4d125`), razem z nowymi waypointami benchmarków i kryterium „wynik nad uszkodzonym obiektem” (`config/validation.json` → `benchmark_criterion`). **Od 29.11.2026 aktywny w aplikacji** (po walidacji obu wersji). Zmiany:
  - `speed_drop.window`: spadek prędkości w oknach kroczących 15 min (tylko wstecz, min. 3 raporty); bierzemy okno o najwyższej funkcji pożądania. Bez okna z 3 raportami zostaje mediana epizodu z v1.0.
  - `behavior.all_null_score_cap = "below_high"`: epizod bez żadnej policzonej cechy zachowania ma wynik co najwyżej `thresholds.high − 10^−decimals`, czyli może być alertem, ale nie alertem wysokim.
  - `input.ais_classes = ["A", "B"]`: oceniamy też statki z raportami klasy B (pole `ais_class` na karcie; v1.0 bez tego klucza = tylko A).
- Karty UI: `run_scoring.py --tracks data/derived/ais_tracks_full.json` → `benchmark_cards.py` → `python3 -P scripts/sar/match_ais.py` (przywraca `evidence_tier`) → `build_grid.py` → `build_manifest.py`. Snapshot UI ma statki klasy A i B (pole `ais_class` na karcie, w UI „AIS class” w karcie statku).
- Walidacja: `run_validation.py` (v1.1 → `validation_report.json`, [VALIDATION_REPORT.md](VALIDATION_REPORT.md)) i `run_validation.py --config config/scoring_config.json` (v1.0 → `validation_report_v1.0.json`, [VALIDATION_REPORT_v1.0.md](VALIDATION_REPORT_v1.0.md)); porównanie: `compare_versions.py` → [VALIDATION_V1_0_VS_V1_1.md](VALIDATION_V1_0_VS_V1_1.md).

## Model

1. **Trajektorie** (`trajectories.py`): z `tracks/*.json` bierzemy tylko raporty nadane przez AIS (`ais_on = 1`) i pozycję raportowaną (`ais_lat/ais_lon`, gdy jest), czyli to, co widziałby operator. Wartości „niedostępne” wg ITU-R M.1371 (SOG 102.3, COG 360, heading 511) → brak. Gęstość: `dense` (mediana odstępu ≤ 30 s), `sparse`, `reconstructed`.
2. **Kontekst** (`context.py`): odległości w EPSG:3035 (STRtree z shapely), najbliższy kabel/rurociąg, wszystkie obiekty w promieniu bufora, głębokość, odległość od pułapki zerującej, Hs z `sea_state.json`.
3. **Epizod**: ciągłe punkty w buforze (`episode.buffer_m`) **jednego** obiektu; przerwa > `max_gap_s` rozcina epizod. Statek dostaje wynik najlepszego epizodu (remis: wyższe `behavior`, potem obiekt z rejestru `config/assets.json`, potem mniejsza odległość).
4. **Cechy** (`features.py`, klucze jak `FeatureId` w kontrakcie):

   | Klucz | Cecha z promptu | Uwagi |
   |---|---|---|
   | `speed_drop` | F1 `sog_drop` | baza: własna przed epizodem → własna po epizodzie → ta sama klasa w komórce 0.5° → brak |
   | `heading_divergence` | F2 `heading_cog_div` | tylko `dense`, ważny heading, Hs ≤ próg |
   | `slow_distance` | F3 `slow_distance_over_asset_km` | km przy obniżonej prędkości i głębokości ≤ zasięg kotwicy |
   | `speed_jitter` | F4 `sog_jerk` | 1.4826·MAD z ΔSOG, tylko przy medianie odstępu ≤ 30 s |

   Każda wartość `null` ma `null_reason`; `basis` = `real` / `reconstructed` / `synthetic` / `missing`.
5. **Wymiary** (nazwy z kontraktu): `proximity`, `anchor_reach`, `behavior` (= „behaviour” z promptu), `trap_distance` (= „trap_clearance”). `behavior` to średnia ważona dostępnych cech z renormalizacją wag; gdy żadnej nie da się policzyć, przyjmuje wartość neutralną `behavior.all_null_value`, która nie może dać kategorii `behaviour_anomaly`.
6. **Wynik**: ważona średnia geometryczna z podłogą 0.01; w pułapce zerującej wynik = 0 (`trap_zeroes_score`).
7. **Kategoria**: `accidental_risk` (kuter: typ AIS 30 albo klasa `fishing`, tylko z epizodem), `behaviour_anomaly` (`behavior` ≥ 0.5 z co najmniej jedną policzoną cechą), `routine`. Stary blok `risk.category` dostaje odpowiednio `accidental` / `anomaly` / `normal`, a w pułapce `trap`.
8. **Poziom dowodu**: zawsze `ais_only`; ustawia go dopiero PROMPT_05 (SAR). Nie mnoży wyniku.
9. **Integralność pozycji**: skoki > 50 kn (przy dt ≥ 10 s) i wzorzec zdublowanego MMSI (A, B, A). Etykieta `position_integrity_anomaly`, nigdy „spoofing”.

## Pola w `alerts_deck.json`

Na poziomie karty statku: `score`, `score_100`, `dimensions`, `features{value, desirability, null_reason, basis}`, `category`, `evidence_tier`, `asset_id`, `episode{start_utc, end_utc, distance_km}`, `explanation`, `config_version`.
W `scoring_detail`: wszystkie epizody (do `output.max_episodes`), `integrity`, baza prędkości, głębokość, zasięg kotwicy, gęstość, odrzucone rekordy, zdania uzasadnienia.
Blok `risk` (kontrakt `WireVessel`) jest wypełniany z wyniku silnika, więc obecne UI pokazuje już nowy wynik.

## Ograniczenia znane na dziś

- Mock nie ma kursu dziobu, więc cecha 2 jest zawsze `null` (`no_heading`).
- Wynik z samego AIS nie widzi statku z wyłączonym AIS (Aurora Bay) ani z fałszywą pozycją (Maris K); to rola poziomu dowodu z SAR.
- Flagi integralności u v21 i v52 to artefakt mocka (przesunięcie boczne na zakrętach toru w `laneState`), nie błąd detektora.
