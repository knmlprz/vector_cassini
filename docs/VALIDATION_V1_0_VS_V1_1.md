# Walidacja v1.0.0 i v1.1.0 obok siebie

Wygenerowano przez `scripts/validation/compare_versions.py` z `public/data/validation_report_v1.0.json` i `public/data/validation_report.json`. Oba raporty liczy `scripts/validation/run_validation.py` na tych samych danych; tu tylko zestawienie.

## Historia: pre-registered, then improved (EN, do prezentacji)

- v1.0.0 was frozen before its first validation (commit `27a15732dc`) and is kept unchanged.
- Its validation exposed three weaknesses: speed drop measured over the whole episode (alerts came after the failure), geometry alone reaching 'high' when no behaviour could be measured, and Class B traffic not scored.
- v1.1.0 fixes these and was frozen before its own validation (commit `5e4d125a5b`), together with the benchmark waypoints and the stricter criterion (score over the damaged asset).
- Same data for both: 20.115 h of recorded normal traffic (2026-11-28T11:53:06Z – 2026-11-29T07:59:59Z), 3 reconstructed benchmarks.
- Benchmarks (score over the damaged asset ≥ 0.4): v1.0.0 2 of 3, v1.1.0 2 of 3. Alerts before the failure in causal replay: v1.0.0 2 of 6, v1.1.0 3 of 6 damaged-asset episodes.
- Normal traffic: v1.0.0 684 alerts per 15011 vessel-episodes (4.6%), v1.1.0 977 per 18423 (5.3%); high-priority episodes 290 → 167.

Trzy odtworzone incydenty i jedno nagranie ruchu to za mało na miary skuteczności: porównujemy zgodność i liczby alarmów.

## Zmiany v1.1

- speed_drop.window: speed drop is measured in trailing time windows inside the episode and the window with the highest desirability is used (v1.0: median of the whole episode, so a sudden slow-down counted only once slow points were the majority).
- behavior.all_null_score_cap: an episode with no computable behaviour feature cannot reach the high threshold (v1.0: neutral 0.5 gave 0.841 > high 0.7 on geometry alone).
- input.ais_classes: Class B position reports are scored too (v1.0: Class A only).

## Benchmarki

| Benchmark | v1.0.0: nad uszkodzonym | v1.1.0: nad uszkodzonym | v1.0.0: maks. (obiekt) | v1.1.0: maks. (obiekt) | Zgodny v1.0.0 (kryterium max_episode) | Zgodny v1.1.0 (kryterium damaged_asset) |
| --- | --- | --- | --- | --- | --- | --- |
| Eagle S | 0.7718 (clion1) | 0.9263 (clion1) | 0.8868 (nordstream) | 1.0 (nordstream) | tak | tak |
| Yi Peng 3 | 0.3162 (bcs) | 0.3162 (bcs) | 0.3162 (bcs) | 0.3162 (bcs) | nie | nie |
| NewNew Polar Bear | 0.9111 (balticconnector) | 1.0 (tg-kingisepp-kaliningrad-system-baltika-0) | 1.0 (tg-baltic-sea-submarine-cable-0) | 1.0 (tg-kingisepp-kaliningrad-system-baltika-0) | tak | tak |

Zgodne wg kryterium własnej wersji: v1.0.0 2/3, v1.1.0 2/3.

## Wyprzedzenie alertu (odtwarzanie przyczynowe)

| Benchmark | Obiekt | Awaria (UTC) | v1.0.0 | v1.1.0 |
| --- | --- | --- | --- | --- |
| Eagle S | estlink2 | 2024-12-25T10:26:00Z | brak (maks. 0.0) | brak (maks. 0.0) |
| Eagle S | clion1 | 2024-12-25T16:44:00Z | brak (maks. 0.3162) | 7 min (0.8694) |
| Yi Peng 3 | bcs | 2024-11-17T08:00:00Z | brak (maks. 0.0) | brak (maks. 0.0) |
| Yi Peng 3 | clion1 | 2024-11-18T02:04:00Z | poza buforem | poza buforem |
| NewNew Polar Bear | balticconnector | 2023-10-07T22:20:00Z | 9 min (0.5348) | 9 min (0.5348) |
| NewNew Polar Bear | tg-sweden-estonia-ee-s-1-0 | 2023-10-07T15:13:00Z | brak (maks. 0.0) | brak (maks. 0.0) |
| NewNew Polar Bear | tg-kingisepp-kaliningrad-system-baltika-0 | 2023-10-07T20:30:00Z | 4 min (0.4547) | 4 min (0.4547) |

## Ruch normalny: fałszywe alarmy

| Miara | v1.0.0 | v1.1.0 |
| --- | --- | --- |
| Oceniane klasy AIS | A | A, B |
| Statki | 3283 | 4046 |
| Epizody nad obiektami | 15011 | 18423 |
| Epizody ≥ alert | 684 (4.6%) | 977 (5.3%) |
| Epizody ≥ high | 290 | 167 |
| Statki z alertem | 180 | 236 |
| Epizody bez cech zachowania ≥ alert | 488 | 626 |
| Epizody bez cech zachowania ≥ high | 219 | 0 |
| Monte Carlo: odsetek alarmów (p5 – mediana – p95) | 3.9% – 4.4% – 12.0% | 4.5% – 5.2% – 11.6% |
| Monte Carlo: eagle_s zgodny | 100.0% | 100.0% |
| Monte Carlo: newnew_polar_bear zgodny | 100.0% | 100.0% |
| Monte Carlo: yi_peng_3 zgodny | 7.0% | 7.0% |

## Liczba policzonych cech zachowania

| Cechy | v1.0.0: epizody / ≥ alert / ≥ high / maks. | v1.1.0: epizody / ≥ alert / ≥ high / maks. |
| --- | --- | --- |
| 0 | 6970 / 488 / 219 / 0.8409 | 7760 / 626 / 0 / 0.6999 |
| 1 | 3092 / 84 / 28 / 0.8409 | 4869 / 147 / 65 / 0.8409 |
| 2 | 4949 / 112 / 43 / 1.0 | 5794 / 204 / 102 / 1.0 |
| 3 | 0 / 0 / 0 / — | 0 / 0 / 0 / — |
| 4 | 0 / 0 / 0 / — | 0 / 0 / 0 / — |

## Metryka operatora: alerty na 100 km kabla na dobę

| Obiekt | Długość km | v1.0.0: alerty (na 100 km/doba) | v1.1.0: alerty (na 100 km/doba) |
| --- | --- | --- | --- |
| Balticconnector | 98.3 | 8 (9.71) | 9 (10.92) |
| BCS East-West Interlink | 212.1 | 0 (0.0) | 0 (0.0) |
| C-Lion1 | 1233.0 | 12 (1.16) | 15 (1.45) |
| Estlink 2 | 147.9 | 1 (0.81) | 2 (1.61) |
| NordBalt | 396.9 | 1 (0.3) | 1 (0.3) |
| Nord Stream 1 and 2 | 5011.9 | 8 (0.19) | 10 (0.24) |
| SE-D 5 | 105.8 | 3 (3.38) | 4 (4.51) |
| SwePol Link | 99.6 | 7 (8.38) | 7 (8.38) |
| Pozostałe linie | 11890.6 | 644 (6.462) | 929 (9.322) |

## Strefy normalnego ruchu: statki z wynikiem ≥ alert

| Strefa | v1.0.0 | v1.1.0 |
| --- | --- | --- |
| anchorage | 11 z 222 (maks. 0.8779) | 15 z 226 (maks. 0.8779) |
| tss_fairway | 130 z 1107 (maks. 1.0) | 177 z 1213 (maks. 1.0) |
| wind_farm | 0 z 2 (maks. 0.0) | 0 z 2 (maks. 0.0) |
| port_approach | 86 z 1847 (maks. 1.0) | 117 z 2278 (maks. 1.0) |
| platform | 0 z 0 (maks. —) | 0 z 0 (maks. —) |

Szczegóły i rozbiór alarmów w torach i przy portach: [VALIDATION_REPORT_v1.0.md](VALIDATION_REPORT_v1.0.md) (v1.0.0) i [VALIDATION_REPORT.md](VALIDATION_REPORT.md) (v1.1.0, aktywny w aplikacji).
