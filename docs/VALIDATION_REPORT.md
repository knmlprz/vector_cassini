# Raport walidacji Cable Risk Score

Wygenerowano: 2026-11-28T15:13:37Z przez `scripts/validation/run_validation.py`. Wszystkie liczby pochodzą z tego skryptu.

## Podsumowanie (EN, do prezentacji)

- Scores consistent with 2 of 3 documented incidents (max-episode score ≥ alert threshold 0.4; reconstructed tracks).
- 331 alerts per 3219 vessel-episodes in 3.115 hours of normal traffic.

3 incydenty i jedno nagranie ruchu to za mało na miary skuteczności; raport podaje tylko zgodność i liczby alarmów.

## Zamrożony config

- Wersja `1.0.0`, `frozen: true`, commit `27a15732dcfc6a6c5db38245886d60d57ddb33ce`.
- Próg alertu 0.4, próg wysoki 0.7.

## Snapshot ruchu normalnego

- Źródło: recorded AIS (aisstream.io) (`synthetic: false`).
- Nagranie: 2026-11-28T11:53:06Z – 2026-11-28T14:59:59Z UTC, 3.115 h, luki: [{'start_utc': '2026-11-28T12:49:29Z', 'end_utc': '2026-11-28T12:49:44Z', 'duration_s': 15.8, 'kind': 'reconnect'}].
- Statki: 2587, epizody nad obiektami: 3219. Gęstość śladów: {'sparse': 2586, 'dense': 1}.

## Benchmarki (ślady odtworzone z raportów, nie nagrany AIS)

| Benchmark | Maks. wynik | Obiekt | Uszkodzony? | Przesunięcie vs awaria | Cechy policzone | Cechy null (powód) | Próg |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Eagle S | 0.9018 | nordstream | nie | — | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | powyżej |
| Yi Peng 3 | 0.3162 | bcs | tak | +0 min | speed_drop, slow_distance | heading_divergence (reconstructed_track), speed_jitter (reconstructed_track) | poniżej |
| NewNew Polar Bear | 0.8409 | balticconnector | tak | +0 min | — | speed_drop (no_baseline), heading_divergence (reconstructed_track), slow_distance (no_baseline), speed_jitter (reconstructed_track) | powyżej |

Epizody nad każdym uszkodzonym obiektem (przesunięcie = najbliższe podejście minus czas awarii ze źródła):

- Eagle S / estlink2: wynik 0.3162, podejście 2024-12-25T10:26:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Eagle S / clion1: wynik 0.7941, podejście 2024-12-25T16:30:00Z, przesunięcie -14 min, awaria w epizodzie: tak.
- Yi Peng 3 / bcs: wynik 0.3162, podejście 2024-11-17T08:00:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- Yi Peng 3 / clion1: no episode inside the buffer of this asset (track never within the buffer).
- NewNew Polar Bear / balticconnector: wynik 0.8409, podejście 2023-10-07T22:20:00Z, przesunięcie +0 min, awaria w epizodzie: tak.
- NewNew Polar Bear / tg-sweden-estonia-ee-s-1-0: wynik 0.2659, podejście 2023-10-07T15:21:00Z, przesunięcie +1 min, awaria w epizodzie: tak.

Na śladach odtworzonych da się policzyć tylko cechy, które nie wymagają gęstego AIS ani kursu dziobu: `heading_divergence` i `speed_jitter` mają zawsze `null_reason = reconstructed_track`. Wynik 2/3 powyżej progu.

## Strefy normalnego ruchu (pułapki)

Statek liczy się do strefy, gdy którykolwiek jego punkt leży w jej obrysie. Wynik = wynik statku (najlepszy epizod).

| Strefa | Statki | Mediana | p90 | Maks. | Powyżej progu |
| --- | --- | --- | --- | --- | --- |
| anchorage | 92 | 0.0 | 0.2236 | 0.8409 | 1 (1.1%) |
| tss_fairway | 582 | 0.2103 | 0.328 | 0.8409 | 56 (9.6%) |
| wind_farm | 2 | 0.0353 | 0.0636 | 0.0707 | 0 (0.0%) |
| port_approach | 1401 | 0.0 | 0.1756 | 0.8409 | 16 (1.1%) |
| platform | 0 | — | — | — | — |

Kutry rybackie: 128, z epizodem nad obiektem 25, z kategorią `accidental_risk` 25 (1.0 spośród tych z epizodem). Kategoria wymaga epizodu (`category.require_episode`).

## Fałszywe alarmy w ruchu normalnym

331 epizodów z wynikiem ≥ 0.4 na 3219 epizodów statków nad obiektami w 3.115 h nagrania (10.3%); 121 statków ma co najmniej jeden taki epizod. Zakładamy, że w tym nagraniu nie było incydentu, więc każdy alarm traktujemy jako fałszywy (górne oszacowanie).

Rozkład wyników epizodów: {'n': 3219, 'min': 0.0, 'median': 0.0, 'p90': 0.4284, 'max': 0.8409, 'n_above_alert': 331, 'share_above_alert': 0.1028, 'n_zero': 2186}.
Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna 0.5): 1920 z 3219; z nich powyżej progu: 284.

## Wrażliwość (Monte Carlo)

200 przebiegów (seed 20261128): wagi ×U(1 ± 0.25), progi ×U(1 ± 0.15), kolejność progów zachowana. Lista parametrów w `config/validation.json`.

| Benchmark | Odsetek przebiegów powyżej progu |
| --- | --- |
| eagle_s | 100.0% |
| newnew_polar_bear | 100.0% |
| yi_peng_3 | 7.0% |

Odsetek fałszywych alarmów: min 8.7%, p5 9.3%, mediana 10.1%, p95 12.6%, maks. 17.6% (próg alertu w przebiegach 0.34–0.4595).

## Ograniczenia i parametry do przemyślenia (niezmienione)

- behavior.all_null_value = 0.5: an episode with no computable behaviour feature still scores (1·1·0.5·1)^(1/4) = 0.841 over a cable within anchor reach, above both alert (0.4) and high (0.7). 284 of 331 alert episodes are of this kind.
- EMODnet DTM covers only 3 corridors (data/derived/dtm_*.tif); elsewhere anchor_reach takes unknown_depth_value = 0.5.
- Most recorded tracks are sparse (density {'sparse': 2586, 'dense': 1}): aisstream.io relays a subset of reports, so speed_jitter and heading_divergence are mostly null with reason sparse_ais.
- Only Class A PositionReport is used (as specified); Class B reports (small craft, part of fishing fleet) are excluded.
- Time offsets of ~0 min (eagle_s/estlink2, yi_peng_3/bcs, newnew_polar_bear/balticconnector) are by construction: the reconstructed tracks place a waypoint at the reported failure time and position, so the offset is not independent evidence.
- newnew_polar_bear passes only through the neutral behaviour value (no feature computable: no speed baseline on the reconstructed track), i.e. on proximity and anchor reach alone.
- Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.
