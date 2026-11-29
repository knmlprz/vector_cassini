# Raport walidacji Cable Risk Score

Wygenerowano: 2026-11-29T07:26:00Z przez `scripts/validation/run_validation.py`. Wszystkie liczby pochodzą z tego skryptu.

## Podsumowanie (EN, do prezentacji)

- Scores consistent with 2 of 3 documented incidents (max-episode score ≥ alert threshold 0.4; reconstructed tracks).
- 275 alerts per 4191 vessel-episodes in 5.0 hours of normal traffic.

3 incydenty i jedno nagranie ruchu to za mało na miary skuteczności; raport podaje tylko zgodność i liczby alarmów.

## Zamrożony config

- Wersja `1.0.0`, `frozen: true`, commit `27a15732dcfc6a6c5db38245886d60d57ddb33ce`.
- Próg alertu 0.4, próg wysoki 0.7.

## Snapshot ruchu normalnego

- Źródło: recorded AIS (aisstream.io) (`synthetic: false`).
- Nagranie: 2026-11-29T02:00:00Z – 2026-11-29T06:59:59Z UTC, 5.0 h, luki: [].
- Statki: 2533, epizody nad obiektami: 4191. Gęstość śladów: {'sparse': 2532, 'dense': 1}.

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

## Wyprzedzenie alertu (lead time)

Odtwarzanie przyczynowe: ślad obcinamy do każdej chwili t ≤ chwila awarii i liczymy wynik tym samym silnikiem (bez danych z przyszłości, także bez bazy prędkości „po epizodzie”). Lead time = awaria minus pierwsza chwila, w której trwający epizod nad uszkodzonym obiektem ma wynik ≥ progu alertu. Skrypt: `scripts/validation/lead_time.py`.

| Benchmark | Obiekt | Awaria (UTC) | Wynik | Lead time | Cechy zachowania w chwili alertu |
| --- | --- | --- | --- | --- | --- |
| Eagle S | estlink2 | 2024-12-25T10:26:00Z | maks. przed awarią 0.0 | brak alertu | — |
| Eagle S | clion1 | 2024-12-25T16:44:00Z | maks. przed awarią 0.3162 | brak alertu | — |
| Yi Peng 3 | bcs | 2024-11-17T08:00:00Z | maks. przed awarią 0.0 | brak alertu | — |
| Yi Peng 3 | clion1 | 2024-11-18T02:04:00Z | ślad poza buforem | — | — |
| NewNew Polar Bear | balticconnector | 2023-10-07T22:20:00Z | alert 2023-10-07T22:16:00Z (0.6502) | 4 min | brak (tylko geometria) |
| NewNew Polar Bear | tg-sweden-estonia-ee-s-1-0 | 2023-10-07T15:20:00Z | maks. przed awarią 0.0 | brak alertu | — |

Ślady benchmarków są odtworzone (punkt w chwili i miejscu awarii z konstrukcji), więc lead time jest orientacyjny.

## Strefy normalnego ruchu (pułapki)

Statek liczy się do strefy, gdy którykolwiek jego punkt leży w jej obrysie. Wynik = wynik statku (najlepszy epizod).

| Strefa | Statki | Mediana | p90 | Maks. | Powyżej progu |
| --- | --- | --- | --- | --- | --- |
| anchorage | 77 | 0.0 | 0.2236 | 0.2659 | 0 (0.0%) |
| tss_fairway | 563 | 0.2236 | 0.3162 | 0.8409 | 46 (8.2%) |
| wind_farm | 0 | — | — | — | — |
| port_approach | 1365 | 0.0 | 0.1592 | 0.9395 | 20 (1.5%) |
| platform | 0 | — | — | — | — |

Kutry rybackie: 139, z epizodem nad obiektem 40, z kategorią `accidental_risk` 40 (1.0 spośród tych z epizodem). Kategoria wymaga epizodu (`category.require_episode`).

## Fałszywe alarmy w ruchu normalnym

275 epizodów z wynikiem ≥ 0.4 na 4191 epizodów statków nad obiektami w 5.0 h nagrania (6.6%); 98 statków ma co najmniej jeden taki epizod. Zakładamy, że w tym nagraniu nie było incydentu, więc każdy alarm traktujemy jako fałszywy (górne oszacowanie).

Rozkład wyników epizodów: {'n': 4191, 'min': 0.0, 'median': 0.0, 'p90': 0.3162, 'max': 1.0, 'n_above_alert': 275, 'share_above_alert': 0.0656, 'n_zero': 2799}.
Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna 0.5): 2437 z 4191; z nich powyżej progu: 251.

## Wrażliwość (Monte Carlo)

200 przebiegów (seed 20261128): wagi ×U(1 ± 0.25), progi ×U(1 ± 0.15), kolejność progów zachowana. Lista parametrów w `config/validation.json`.

| Benchmark | Odsetek przebiegów powyżej progu |
| --- | --- |
| eagle_s | 100.0% |
| newnew_polar_bear | 100.0% |
| yi_peng_3 | 7.0% |

Odsetek fałszywych alarmów: min 5.1%, p5 5.4%, mediana 6.4%, p95 10.8%, maks. 19.1% (próg alertu w przebiegach 0.34–0.4595).

## Ograniczenia i parametry do przemyślenia (niezmienione)

- behavior.all_null_value = 0.5: an episode with no computable behaviour feature still scores (1·1·0.5·1)^(1/4) = 0.841 over a cable within anchor reach, above both alert (0.4) and high (0.7). 251 of 275 alert episodes are of this kind.
- EMODnet DTM covers only 3 corridors (data/derived/dtm_*.tif); elsewhere anchor_reach takes unknown_depth_value = 0.5.
- Most recorded tracks are sparse (density {'sparse': 2532, 'dense': 1}): aisstream.io relays a subset of reports, so speed_jitter and heading_divergence are mostly null with reason sparse_ais.
- Only Class A PositionReport is used (as specified); Class B reports (small craft, part of fishing fleet) are excluded.
- Time offsets of ~0 min (eagle_s/estlink2, yi_peng_3/bcs, newnew_polar_bear/balticconnector) are by construction: the reconstructed tracks place a waypoint at the reported failure time and position, so the offset is not independent evidence.
- newnew_polar_bear passes only through the neutral behaviour value (no feature computable: no speed baseline on the reconstructed track), i.e. on proximity and anchor reach alone.
- Lead time: only 1 of 5 damaged-asset episodes reach the alert threshold before the failure time when the track is cut at each moment (causal replay). speed_drop uses the median SOG of the whole episode, so a sudden slow-down counts only once slow points are the majority of the episode (Eagle S over C-Lion1: slows at 16:32, failure 16:44, alert at ~17:02). As frozen, the score suits post-incident forensics better than early warning; a windowed speed feature needs a new config version and re-validation.
- Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.
