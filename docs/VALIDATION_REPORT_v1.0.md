# Raport walidacji Cable Risk Score (config 1.0.0)

Wygenerowano: 2026-11-29T09:02:17Z przez `scripts/validation/run_validation.py`. Wszystkie liczby pochodzą z tego skryptu.

## Podsumowanie (EN, do prezentacji)

- Scores consistent with 2 of 3 documented incidents (max-episode score ≥ alert threshold 0.4; reconstructed tracks).
- 684 alerts per 15011 vessel-episodes in 20.115 hours of normal traffic.

3 incydenty i jedno nagranie ruchu to za mało na miary skuteczności; raport podaje tylko zgodność i liczby alarmów.

## Zamrożony config

- Wersja `1.0.0`, `frozen: true`, commit `27a15732dcfc6a6c5db38245886d60d57ddb33ce`.
- Próg alertu 0.4, próg wysoki 0.7.

## Snapshot ruchu normalnego

- Źródło: recorded AIS (aisstream.io), normal-traffic recording (`synthetic: false`).
- Nagranie: 2026-11-28T11:53:06Z – 2026-11-29T07:59:59Z UTC, 20.115 h, luki: [{'start_utc': '2026-11-28T12:49:29Z', 'end_utc': '2026-11-28T12:49:44Z', 'duration_s': 15.8, 'kind': 'reconnect'}].
- Statki: 3283, epizody nad obiektami: 15011. Gęstość śladów: {'sparse': 3281, 'dense': 2}.

## Benchmarki (ślady odtworzone z raportów, nie nagrany AIS)

Kryterium zgodności w tej wersji: **najwyższy wynik epizodu (dowolny obiekt), jak w pre-rejestracji v1.0** ≥ próg alertu. Tabela podaje oba warianty.

| Benchmark | Wynik nad uszkodzonym obiektem | Maks. wynik (obiekt, uszkodzony?) | Cechy policzone (maks.) | Cechy null (powód) | Zgodny (kryterium wersji) |
| --- | --- | --- | --- | --- | --- |
| Eagle S | 0.7718 (clion1) | 0.8868 (nordstream, nie) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | tak |
| Yi Peng 3 | 0.3162 (bcs) | 0.3162 (bcs, tak) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | nie |
| NewNew Polar Bear | 0.9111 (balticconnector) | 1.0 (tg-baltic-sea-submarine-cable-0, nie) | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | tak |

Epizody nad każdym uszkodzonym obiektem (przesunięcie = najbliższe podejście minus czas awarii ze źródła):

- Eagle S / estlink2: wynik 0.3162, podejście 2024-12-25T10:26:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Eagle S / clion1: wynik 0.7718, podejście 2024-12-25T16:30:00Z, przesunięcie -14 min, awaria w epizodzie: tak.
- Yi Peng 3 / bcs: wynik 0.3162, podejście 2024-11-17T08:00:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Yi Peng 3 / clion1: no episode inside the buffer of this asset (track never within the buffer).
- NewNew Polar Bear / balticconnector: wynik 0.9111, podejście 2023-10-07T22:20:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- NewNew Polar Bear / tg-sweden-estonia-ee-s-1-0: wynik 0.1, podejście 2023-10-07T15:14:00Z, przesunięcie +1 min, awaria w epizodzie: tak.
- NewNew Polar Bear / tg-kingisepp-kaliningrad-system-baltika-0: wynik 0.8091, podejście 2023-10-07T20:20:00Z, przesunięcie -10 min, awaria w epizodzie: tak.

Na śladach odtworzonych da się policzyć tylko cechy, które nie wymagają gęstego AIS ani kursu dziobu: `heading_divergence` i `speed_jitter` mają zawsze `null_reason = reconstructed_track`. Zgodne wg kryterium wersji: 2/3.

## Wyprzedzenie alertu (lead time)

Odtwarzanie przyczynowe: ślad obcinamy do każdej chwili t ≤ chwila awarii i liczymy wynik tym samym silnikiem (bez danych z przyszłości, także bez bazy prędkości „po epizodzie”). Lead time = awaria minus pierwsza chwila, w której trwający epizod nad uszkodzonym obiektem ma wynik ≥ progu alertu. Skrypt: `scripts/validation/lead_time.py`.

| Benchmark | Obiekt | Awaria (UTC) | Wynik | Lead time | Cechy zachowania w chwili alertu |
| --- | --- | --- | --- | --- | --- |
| Eagle S | estlink2 | 2024-12-25T10:26:00Z | maks. przed awarią 0.0 | brak alertu | — |
| Eagle S | clion1 | 2024-12-25T16:44:00Z | maks. przed awarią 0.3162 | brak alertu | — |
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
| anchorage | 222 | 0.1674 | 0.3162 | 0.8779 | 11 (5.0%) |
| tss_fairway | 1107 | 0.2591 | 0.519 | 1.0 | 130 (11.7%) |
| wind_farm | 2 | 0.0 | 0.0 | 0.0 | 0 (0.0%) |
| port_approach | 1847 | 0.0 | 0.3124 | 1.0 | 86 (4.7%) |
| platform | 0 | — | — | — | — |

Kutry rybackie: 182, z epizodem nad obiektem 55, z kategorią `accidental_risk` 55 (1.0 spośród tych z epizodem). Kategoria wymaga epizodu (`category.require_episode`).

## Fałszywe alarmy w ruchu normalnym

684 epizodów z wynikiem ≥ 0.4 na 15011 epizodów statków nad obiektami w 20.115 h nagrania (4.6%); 180 statków ma co najmniej jeden taki epizod. Zakładamy, że w tym nagraniu nie było incydentu, więc każdy alarm traktujemy jako fałszywy (górne oszacowanie).

Klasy AIS oceniane: A; statki wg klasy: {'A': 3283}. Głębokość EMODnet znana w 11178 z 15011 epizodów.

Rozkład wyników epizodów: {'n': 15011, 'min': 0.0, 'median': 0.0, 'p90': 0.3162, 'max': 1.0, 'n_above_alert': 684, 'share_above_alert': 0.0456, 'n_zero': 9667}.
Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna 0.5): 6970 z 15011; z nich powyżej progu: 488.

### Liczba policzonych cech zachowania a wynik

| Cechy policzone | Epizody | Mediana | p90 | Maks. | ≥ alert | ≥ high |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 6970 | 0.0 | 0.0 | 0.8409 | 488 | 219 |
| 1 | 3092 | 0.0 | 0.2659 | 0.8409 | 84 | 28 |
| 2 | 4949 | 0.2528 | 0.3162 | 1.0 | 112 | 43 |
| 3 | 0 | — | — | — | 0 | 0 |
| 4 | 0 | — | — | — | 0 | 0 |

### Metryka operatora: alerty na 100 km kabla na dobę

Nagranie = 0.838 doby. Alert = epizod z wynikiem ≥ 0.4; „high” = ≥ 0.7. Długość = długość linii obiektu w `cables.geojson` (cała trasa).

| Obiekt | Długość km | Epizody | Alerty | High | Statki z alertem | Alerty / 100 km / doba |
| --- | --- | --- | --- | --- | --- | --- |
| Balticconnector | 98.3 | 42 | 8 | 7 | 4 | 9.71 |
| BCS East-West Interlink | 212.1 | 7 | 0 | 0 | 0 | 0.0 |
| C-Lion1 | 1233.0 | 723 | 12 | 8 | 11 | 1.16 |
| Estlink 2 | 147.9 | 58 | 1 | 1 | 1 | 0.81 |
| NordBalt | 396.9 | 140 | 1 | 1 | 1 | 0.3 |
| Nord Stream 1 and 2 | 5011.9 | 432 | 8 | 4 | 6 | 0.19 |
| SE-D 5 | 105.8 | 12 | 3 | 1 | 3 | 3.38 |
| SwePol Link | 99.6 | 7 | 7 | 5 | 4 | 8.38 |

Bez linii w `cables.geojson` (nie liczymy): balticpipe, estlink1, fennoskan.

Pozostałe linie (poza rejestrem, 206 z epizodami, razem 11890.6 km): 644 alertów, 6.462 na 100 km na dobę.

### Skąd alerty w torach (TSS) i przy podejściach do portów

Statek należy do strefy, gdy którykolwiek jego punkt leży w obrysie; alarmujący epizod może leżeć gdzie indziej na trasie. Podejście do portu zeruje wynik tylko wtedy, gdy mediana odległości epizodu od strefy wynosi 0, więc statek, który wpłynął do portu, może mieć alert z epizodu sprzed wejścia.

- **tss_fairway**: 130 statków z wynikiem ≥ 0.4. Alarmujący epizod w strefie: 67, poza nią: 42, statek bez epizodu (wynik z najbliższego punktu): 21. Zachowanie zmierzone: 75, bez żadnej cechy: 34. speed_drop ≥ 0.5 pożądania: 55, slow_distance ≥ 0.5: 4. Baza prędkości: own_after 14, own 48, fleet_cell 13, none 34. Głębokość znana: 56. Klasy statków: {'cargo': 42, 'tanker': 22, 'passenger': 31, 'other': 25, 'tug': 4, 'fishing': 6}.
  Najwyższe: VICTORIA 1 (passenger) 1.0 nad tg-baltic-sea-submarine-cable-0, epizod w strefie, SOG 10.3 kn, speed_drop 0.4704 (baza fleet_cell); RAID (cargo) 0.9458 nad clion1, epizod w strefie, SOG 5.7 kn, speed_drop 0.4175 (baza fleet_cell); WLA 60 (other) 0.8877 nad helcom-pl-gazoci-g-lotos-petrobaltic, epizod poza strefą, SOG 4.3 kn, speed_drop 0.5817 (baza own); SORSI (cargo) 0.8779 nad tg-sweden-estonia-ee-s-1-0, epizod w strefie, SOG 5.1 kn, speed_drop 0.6383 (baza own); FL STOROE (cargo) 0.8636 nad tg-baltica-0, epizod poza strefą, SOG 6.1 kn, speed_drop 0.396 (baza own_after).
- **port_approach**: 86 statków z wynikiem ≥ 0.4. Alarmujący epizod w strefie: 8, poza nią: 68, statek bez epizodu (wynik z najbliższego punktu): 10. Zachowanie zmierzone: 54, bez żadnej cechy: 22. speed_drop ≥ 0.5 pożądania: 39, slow_distance ≥ 0.5: 4. Baza prędkości: own_after 8, own 37, fleet_cell 9, none 22. Głębokość znana: 39. Klasy statków: {'cargo': 22, 'tanker': 14, 'passenger': 28, 'other': 16, 'fishing': 5, 'tug': 1}.
  Najwyższe: VICTORIA 1 (passenger) 1.0 nad tg-baltic-sea-submarine-cable-0, epizod w strefie, SOG 10.3 kn, speed_drop 0.4704 (baza fleet_cell); RAID (cargo) 0.9458 nad clion1, epizod poza strefą, SOG 5.7 kn, speed_drop 0.4175 (baza fleet_cell); X-PRESS MULHACEN (cargo) 0.9094 nad helcom-pl-gazoci-g-psg, epizod poza strefą, SOG 4.0 kn, speed_drop 0.5562 (baza fleet_cell); WLA 60 (other) 0.8877 nad helcom-pl-gazoci-g-lotos-petrobaltic, epizod poza strefą, SOG 4.3 kn, speed_drop 0.5817 (baza own); SORSI (cargo) 0.8779 nad tg-sweden-estonia-ee-s-1-0, epizod poza strefą, SOG 5.1 kn, speed_drop 0.6383 (baza own).

## Wrażliwość (Monte Carlo)

200 przebiegów (seed 20261128): wagi ×U(1 ± 0.25), progi ×U(1 ± 0.15), kolejność progów zachowana. Lista parametrów w `config/validation.json`.

| Benchmark | Odsetek przebiegów zgodnych (kryterium wersji) |
| --- | --- |
| eagle_s | 100.0% |
| newnew_polar_bear | 100.0% |
| yi_peng_3 | 7.0% |

Odsetek fałszywych alarmów: min 3.6%, p5 3.9%, mediana 4.4%, p95 12.0%, maks. 22.0% (próg alertu w przebiegach 0.34–0.4595).

## Ograniczenia i parametry do przemyślenia

- behavior.all_null_value = 0.5: an episode with no computable behaviour feature still scores (1·1·0.5·1)^(1/4) = 0.841 over a cable within anchor reach, above both alert (0.4) and high (0.7). 488 of 684 alert episodes are of this kind.
- EMODnet depth is known for 11178 of 15011 episodes (74.5%; DTM along all registry routes plus 3 corridors); elsewhere anchor_reach takes unknown_depth_value = 0.5.
- Most recorded tracks are sparse (density {'sparse': 3281, 'dense': 2}): aisstream.io relays a subset of reports, so speed_jitter and heading_divergence are mostly null with reason sparse_ais.
- Only Class A PositionReport is used (as specified); Class B reports (small craft, part of fishing fleet) are excluded.
- Time offsets of ~0 min (eagle_s/estlink2, yi_peng_3/bcs, newnew_polar_bear/balticconnector) are by construction: the reconstructed tracks place a waypoint at the reported failure time and position, so the offset is not independent evidence.
- Lead time: only 2 of 6 damaged-asset episodes reach the alert threshold before the failure time when the track is cut at each moment (causal replay). speed_drop uses the median SOG of the whole episode, so a sudden slow-down counts only once slow points are the majority of the episode. As frozen, the score suits post-incident forensics better than early warning.
- Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.
