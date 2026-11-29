# Raport walidacji Cable Risk Score (config 1.1.0)

Wygenerowano: 2026-11-29T09:22:04Z przez `scripts/validation/run_validation.py`. Wszystkie liczby pochodzą z tego skryptu.

## Podsumowanie (EN, do prezentacji)

- Scores consistent with 2 of 3 documented incidents (score over a damaged asset ≥ alert threshold 0.4; reconstructed tracks).
- 977 alerts per 18423 vessel-episodes in 20.115 hours of normal traffic.

3 incydenty i jedno nagranie ruchu to za mało na miary skuteczności; raport podaje tylko zgodność i liczby alarmów.

## Zamrożony config

- Wersja `1.1.0`, `frozen: true`, commit `5e4d125a5b105992d529b1ebe2c040b9e572e10a`.
- Próg alertu 0.4, próg wysoki 0.7.

## Snapshot ruchu normalnego

- Źródło: recorded AIS (aisstream.io), normal-traffic recording (`synthetic: false`).
- Nagranie: 2026-11-28T11:53:06Z – 2026-11-29T07:59:59Z UTC, 20.115 h, luki: [{'start_utc': '2026-11-28T12:49:29Z', 'end_utc': '2026-11-28T12:49:44Z', 'duration_s': 15.8, 'kind': 'reconnect'}].
- Statki: 4046, epizody nad obiektami: 18423. Gęstość śladów: {'sparse': 4044, 'dense': 2}.

## Benchmarki (ślady odtworzone z raportów, nie nagrany AIS)

Kryterium zgodności w tej wersji: **wynik nad uszkodzonym obiektem** ≥ próg alertu. Tabela podaje oba warianty.

| Benchmark | Wynik nad uszkodzonym obiektem | Maks. wynik (obiekt, uszkodzony?) | Cechy policzone (maks.) | Cechy null (powód) | Zgodny (kryterium wersji) |
| --- | --- | --- | --- | --- | --- |
| Eagle S | 0.9263 (clion1) | 1.0 (nordstream, nie) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | tak |
| Yi Peng 3 | 0.3162 (bcs) | 0.3162 (bcs, tak) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | nie |
| NewNew Polar Bear | 1.0 (tg-kingisepp-kaliningrad-system-baltika-0) | 1.0 (tg-kingisepp-kaliningrad-system-baltika-0, tak) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | tak |

Epizody nad każdym uszkodzonym obiektem (przesunięcie = najbliższe podejście minus czas awarii ze źródła):

- Eagle S / estlink2: wynik 0.3162, podejście 2024-12-25T10:26:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Eagle S / clion1: wynik 0.9263, podejście 2024-12-25T16:30:00Z, przesunięcie -14 min, awaria w epizodzie: tak.
- Yi Peng 3 / bcs: wynik 0.3162, podejście 2024-11-17T08:00:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Yi Peng 3 / clion1: no episode inside the buffer of this asset (track never within the buffer).
- NewNew Polar Bear / balticconnector: wynik 0.9111, podejście 2023-10-07T22:20:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- NewNew Polar Bear / tg-sweden-estonia-ee-s-1-0: wynik 0.1, podejście 2023-10-07T15:14:00Z, przesunięcie +1 min, awaria w epizodzie: tak.
- NewNew Polar Bear / tg-kingisepp-kaliningrad-system-baltika-0: wynik 1.0, podejście 2023-10-07T20:20:00Z, przesunięcie -10 min, awaria w epizodzie: tak.

Na śladach odtworzonych da się policzyć tylko cechy, które nie wymagają gęstego AIS ani kursu dziobu: `heading_divergence` i `speed_jitter` mają zawsze `null_reason = reconstructed_track`. Zgodne wg kryterium wersji: 2/3.

## Wyprzedzenie alertu (lead time)

Odtwarzanie przyczynowe: ślad obcinamy do każdej chwili t ≤ chwila awarii i liczymy wynik tym samym silnikiem (bez danych z przyszłości, także bez bazy prędkości „po epizodzie”). Lead time = awaria minus pierwsza chwila, w której trwający epizod nad uszkodzonym obiektem ma wynik ≥ progu alertu. Skrypt: `scripts/validation/lead_time.py`.

| Benchmark | Obiekt | Awaria (UTC) | Wynik | Lead time | Cechy zachowania w chwili alertu |
| --- | --- | --- | --- | --- | --- |
| Eagle S | estlink2 | 2024-12-25T10:26:00Z | maks. przed awarią 0.0 | brak alertu | — |
| Eagle S | clion1 | 2024-12-25T16:44:00Z | alert 2024-12-25T16:37:00Z (0.8694) | 7 min | speed_drop, slow_distance |
| Yi Peng 3 | bcs | 2024-11-17T08:00:00Z | maks. przed awarią 0.0 | brak alertu | — |
| Yi Peng 3 | clion1 | 2024-11-18T02:04:00Z | ślad poza buforem | — | — |
| NewNew Polar Bear | balticconnector | 2023-10-07T22:20:00Z | alert 2023-10-07T22:11:00Z (0.5348) | 9 min | speed_drop, slow_distance |
| NewNew Polar Bear | tg-sweden-estonia-ee-s-1-0 | 2023-10-07T15:13:00Z | maks. przed awarią 0.0 | brak alertu | — |
| NewNew Polar Bear | tg-kingisepp-kaliningrad-system-baltika-0 | 2023-10-07T20:30:00Z | alert 2023-10-07T20:26:00Z (0.4547) | 4 min | speed_drop, slow_distance |

Ślady benchmarków są odtworzone (punkt w chwili i miejscu awarii z konstrukcji), więc lead time jest orientacyjny.

## Strefy normalnego ruchu (pułapki)

Statek liczy się do strefy, gdy którykolwiek jego punkt leży w jej obrysie. Wynik = wynik statku (najlepszy epizod).

| Strefa | Statki | Mediana | p90 | Maks. | Powyżej progu |
| --- | --- | --- | --- | --- | --- |
| anchorage | 226 | 0.1734 | 0.3162 | 0.8779 | 15 (6.6%) |
| tss_fairway | 1213 | 0.2518 | 0.6261 | 1.0 | 177 (14.6%) |
| wind_farm | 2 | 0.0 | 0.0 | 0.0 | 0 (0.0%) |
| port_approach | 2278 | 0.0 | 0.3015 | 1.0 | 117 (5.1%) |
| platform | 0 | — | — | — | — |

Kutry rybackie: 230, z epizodem nad obiektem 79, z kategorią `accidental_risk` 79 (1.0 spośród tych z epizodem). Kategoria wymaga epizodu (`category.require_episode`).

## Fałszywe alarmy w ruchu normalnym

977 epizodów z wynikiem ≥ 0.4 na 18423 epizodów statków nad obiektami w 20.115 h nagrania (5.3%); 236 statków ma co najmniej jeden taki epizod. Zakładamy, że w tym nagraniu nie było incydentu, więc każdy alarm traktujemy jako fałszywy (górne oszacowanie).

Klasy AIS oceniane: A, B; statki wg klasy: {'A': 3283, 'B': 763}. Głębokość EMODnet znana w 12659 z 18423 epizodów.

Rozkład wyników epizodów: {'n': 18423, 'min': 0.0, 'median': 0.0, 'p90': 0.3162, 'max': 1.0, 'n_above_alert': 977, 'share_above_alert': 0.053, 'n_zero': 12217}.
Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna 0.5): 7760 z 18423; z nich powyżej progu: 626.

### Liczba policzonych cech zachowania a wynik

| Cechy policzone | Epizody | Mediana | p90 | Maks. | ≥ alert | ≥ high |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 7760 | 0.0 | 0.0 | 0.6999 | 626 | 0 |
| 1 | 4869 | 0.0 | 0.2649 | 0.8409 | 147 | 65 |
| 2 | 5794 | 0.2479 | 0.3162 | 1.0 | 204 | 102 |
| 3 | 0 | — | — | — | 0 | 0 |
| 4 | 0 | — | — | — | 0 | 0 |

### Metryka operatora: alerty na 100 km kabla na dobę

Nagranie = 0.838 doby. Alert = epizod z wynikiem ≥ 0.4; „high” = ≥ 0.7. Długość = długość linii obiektu w `cables.geojson` (cała trasa).

| Obiekt | Długość km | Epizody | Alerty | High | Statki z alertem | Alerty / 100 km / doba |
| --- | --- | --- | --- | --- | --- | --- |
| Balticconnector | 98.3 | 42 | 9 | 1 | 5 | 10.92 |
| BCS East-West Interlink | 212.1 | 7 | 0 | 0 | 0 | 0.0 |
| C-Lion1 | 1233.0 | 808 | 15 | 8 | 14 | 1.45 |
| Estlink 2 | 147.9 | 58 | 2 | 2 | 2 | 1.61 |
| NordBalt | 396.9 | 141 | 1 | 0 | 1 | 0.3 |
| Nord Stream 1 and 2 | 5011.9 | 432 | 10 | 5 | 7 | 0.24 |
| SE-D 5 | 105.8 | 12 | 4 | 1 | 3 | 4.51 |
| SwePol Link | 99.6 | 7 | 7 | 0 | 4 | 8.38 |

Bez linii w `cables.geojson` (nie liczymy): balticpipe, estlink1, fennoskan.

Pozostałe linie (poza rejestrem, 224 z epizodami, razem 11890.6 km): 929 alertów, 9.322 na 100 km na dobę.

### Skąd alerty w torach (TSS) i przy podejściach do portów

Statek należy do strefy, gdy którykolwiek jego punkt leży w obrysie; alarmujący epizod może leżeć gdzie indziej na trasie. Podejście do portu zeruje wynik tylko wtedy, gdy mediana odległości epizodu od strefy wynosi 0, więc statek, który wpłynął do portu, może mieć alert z epizodu sprzed wejścia.

- **tss_fairway**: 177 statków z wynikiem ≥ 0.4. Alarmujący epizod w strefie: 92, poza nią: 57, statek bez epizodu (wynik z najbliższego punktu): 28. Zachowanie zmierzone: 110, bez żadnej cechy: 39. speed_drop ≥ 0.5 pożądania: 94, slow_distance ≥ 0.5: 4. Baza prędkości: own_after 24, own 65, fleet_cell 21, none 39. Głębokość znana: 74. Klasy statków: {'cargo': 49, 'tanker': 23, 'passenger': 48, 'other': 43, 'fishing': 8, 'tug': 6}.
  Najwyższe: VICTORIA 1 (passenger) 1.0 nad tg-baltic-sea-submarine-cable-0, epizod w strefie, SOG 10.3 kn, speed_drop 0.4396 (baza fleet_cell); RAID (cargo) 0.9458 nad clion1, epizod w strefie, SOG 5.7 kn, speed_drop 0.4124 (baza fleet_cell); REGLAMENT (tanker) 0.8962 nad nordstream, epizod w strefie, SOG 11.0 kn, speed_drop 0.418 (baza own); WLA 60 (other) 0.8877 nad helcom-pl-gazoci-g-lotos-petrobaltic, epizod poza strefą, SOG 4.3 kn, speed_drop 0.5817 (baza own); SORSI (cargo) 0.8779 nad tg-sweden-estonia-ee-s-1-0, epizod w strefie, SOG 5.1 kn, speed_drop 0.5887 (baza own).
- **port_approach**: 117 statków z wynikiem ≥ 0.4. Alarmujący epizod w strefie: 17, poza nią: 89, statek bez epizodu (wynik z najbliższego punktu): 11. Zachowanie zmierzone: 82, bez żadnej cechy: 24. speed_drop ≥ 0.5 pożądania: 65, slow_distance ≥ 0.5: 4. Baza prędkości: own_after 14, own 55, fleet_cell 13, none 24. Głębokość znana: 55. Klasy statków: {'cargo': 28, 'tanker': 15, 'passenger': 39, 'other': 25, 'fishing': 8, 'tug': 2}.
  Najwyższe: VICTORIA 1 (passenger) 1.0 nad tg-baltic-sea-submarine-cable-0, epizod w strefie, SOG 10.3 kn, speed_drop 0.4396 (baza fleet_cell); RAID (cargo) 0.9458 nad clion1, epizod poza strefą, SOG 5.7 kn, speed_drop 0.4124 (baza fleet_cell); X-PRESS MULHACEN (cargo) 0.9094 nad helcom-pl-gazoci-g-psg, epizod poza strefą, SOG 4.0 kn, speed_drop 0.6966 (baza fleet_cell); ADLER IV (passenger) 0.8922 nad emodnet-pow-pcablesbshcontis-6, epizod poza strefą, SOG 1.1 kn, speed_drop 0.4054 (baza fleet_cell); WLA 60 (other) 0.8877 nad helcom-pl-gazoci-g-lotos-petrobaltic, epizod poza strefą, SOG 4.3 kn, speed_drop 0.5817 (baza own).

## Wrażliwość (Monte Carlo)

200 przebiegów (seed 20261128): wagi ×U(1 ± 0.25), progi ×U(1 ± 0.15), kolejność progów zachowana. Lista parametrów w `config/validation.json`.

| Benchmark | Odsetek przebiegów zgodnych (kryterium wersji) |
| --- | --- |
| eagle_s | 100.0% |
| newnew_polar_bear | 100.0% |
| yi_peng_3 | 7.0% |

Odsetek fałszywych alarmów: min 4.2%, p5 4.5%, mediana 5.2%, p95 11.6%, maks. 20.7% (próg alertu w przebiegach 0.34–0.4595).

## Ograniczenia i parametry do przemyślenia

- behavior.all_null_score_cap = below_high: 626 of 977 alert episodes have no computable behaviour feature; they are capped below high (0 reach high), so they appear as medium alerts on proximity and anchor reach alone.
- EMODnet depth is known for 12659 of 18423 episodes (68.7%; DTM along all registry routes plus 3 corridors); elsewhere anchor_reach takes unknown_depth_value = 0.5.
- Most recorded tracks are sparse (density {'sparse': 4044, 'dense': 2}): aisstream.io relays a subset of reports, so speed_jitter and heading_divergence are mostly null with reason sparse_ais.
- Time offsets of ~0 min (eagle_s/estlink2, yi_peng_3/bcs, newnew_polar_bear/balticconnector) are by construction: the reconstructed tracks place a waypoint at the reported failure time and position, so the offset is not independent evidence.
- Lead time: only 3 of 6 damaged-asset episodes reach the alert threshold before the failure time when the track is cut at each moment (causal replay). speed_drop is measured in trailing windows (speed_drop.window), so the remaining misses come from the reconstructed tracks (no slow-down before the failure time in the reconstruction).
- Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.
