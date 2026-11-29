# Prezentacja: plan slajdów pod pitch

Slajdy wspierają scenariusz z [PITCH.md](PITCH.md), sekcja 3; numery slajdów i czasy są te same.

**Gotowa talia:** https://claude.ai/artifact/Ez4L5iAeGL1dmR5k8i6LAH (8 slajdów pitchu + 7 zapasowych B1–B7, tekst do powiedzenia w notatkach prelegenta; eksport do PDF/PPTX z menu talii). Zrzuty z aplikacji zrobione 29.11.2026 na configu 1.1.0; stare zrzuty w `docs/img/` (ship_panel_context, forensics_*) pokazują dane syntetyczne i config 1.0, nie używać ich na scenie. Teksty na slajdach są po angielsku (jak aplikacja), opisy i uwagi po polsku.

## Zasady

- **Slajd mówi mniej niż narrator.** Najwyżej jeden nagłówek i jedna liczba albo jeden obraz. Jury ma słuchać, nie czytać.
- **Gwiazdą jest demo**, nie slajdy. 7 slajdów głównych na 3 minuty, w tym jeden „przejściowy” do przeglądarki.
- **Wygląd jak aplikacja:** ciemny granat, IBM Plex Sans na tekst, JetBrains Mono na liczby, ten sam akcent kolorystyczny co alerty w UI. Proporcje 16:9.
- **Każdy obraz z danych ma podpis źródła** małą czcionką (np. „Contains modified Copernicus Sentinel data (2024)”, „Track reconstructed from public reporting”). To wymóg licencji i nasz argument o uczciwości danych.
- Obrazy bierzemy z [img/](img/); brakujące robimy zrzutem z aplikacji (Playwright, 1920×1080).

## Slajdy główne

| # | Czas | Nagłówek na slajdzie | Treść wizualna | Obraz / źródło |
|---|---|---|---|---|
| 0 | przed startem | **V.E.C.T.O.R. Maritime** · “Who is over my cable?” | Logo, nazwa, wyzwanie #3, mapa Bałtyku z kablami w tle | zrzut mapy z aplikacji, warstwa kabli |
| 1 | 0:00–0:20 | “AIS was on the whole time.” | Ślad Eagle S nad Zatoką Fińską, przecięte kable na czerwono, skala „~100 km” | [img/benchmark_eagle_s.png](img/benchmark_eagle_s.png); podpis: “Track reconstructed from public reporting” |
| 2 | 0:20–0:45 | “3 cuts. 14 months. 2 with AIS on.” | Oś czasu z trzema incydentami (statek, obiekt, AIS on/off); pod spodem pytanie operatora “Who is over my kilometre 34?” i odznaka “EU CER risk assessment: 2027” | tabela z [TAIKAI_SUMMARY.md](TAIKAI_SUMMARY.md); cytat operatora, jeśli zdobędziemy (PITCH.md, sekcja 7) |
| 3 | 0:45–1:45 | “From the cable's point of view” | Dwa małe zrzuty: Triage i Forensics, napis “Live demo”. Na tym slajdzie przełączamy się do przeglądarki | [img/ship_panel_context.png](img/ship_panel_context.png), [img/forensics_replay_threshold.png](img/forensics_replay_threshold.png) |
| 4 | 1:45–2:05 | “Space data is the independent witness” | Cztery kafelki, każdy: źródło + jedno zdanie + jedna liczba. Sentinel-1: “37 ships confirmed, 1 dark candidate”. Sentinel-2: “234 m object at Yi Peng 3's anchorage”. EMODnet: “seabed depth → anchor reach”. Copernicus Marine: “storms flagged as blind spots” | [img/sar_demo_gulf_finland_20261129T045746.png](img/sar_demo_gulf_finland_20261129T045746.png), [img/s2_yi_peng_3_kattegat.png](img/s2_yi_peng_3_kattegat.png) |
| 5 | 2:05–2:30 | “Frozen before we tested it” | Trzy liczby w mono: **2 / 3** incidents consistent · **5.3%** alert rate in 20 h of real traffic (upper bound) · **100%** of 200 sensitivity runs keep Eagle S consistent. Pod spodem skrót commita configu `5e4d125` | [VALIDATION_REPORT.md](VALIDATION_REPORT.md) |
| 6 | 2:30–2:48 | “Who pays” | Trzy kolumny w kolejności wejścia: **1. Cable & pipeline operators** (forensic report → triage per protected km) · **2. Insurers & law firms** (report per incident) · **3. Navies & coast guards** (offline licence, EU data). Strzałka “now → next → later” | [PITCH.md](PITCH.md), sekcja 3 |
| 7 | 2:48–3:00 | “We're staying on it.” | Zdjęcia/imiona zespołu z jedną rolą każdy; prośba w ramce: “Ask: one cable operator for a pilot on its as-laid route”. Link do repo / QR do demo | — |

Slajd 7 zostaje na ekranie przez całe Q&A.

## Demo (slajd 3, 60 sekund)

Przygotowanie: aplikacja otwarta w pełnym ekranie (F11), dwie karty przeglądarki już załadowane, powiększenie 125%, kursor duży. Adresy sprawdzić na próbie (parametry z [lib/mission.ts](../lib/mission.ts)):

- karta 1, Triage: `/?ws=telecom&asset=clion1`
- karta 2, Forensics: `/?ws=telecom&asset=clion1&mode=forensics&from=2024-12-22T00:00Z&to=2024-12-28T00:00Z&preset=eagle_s`

| Czas | Klik | Narrator mówi o… |
|---|---|---|
| 0:45 | karta 1: mapa z kablem C-Lion1 i ruchem | „real AIS traffic, recorded last night” |
| 0:55 | filtr „Behaviour”, górna karta (SKANE, 0.49) | wynik, uzasadnienie, Sensor Blind Spots, evidence tier (Sentinel-1) |
| 1:15 | karta 2: Forensics, ranking statków nad segmentem | „the day after a cut” |
| 1:25 | „Replay: Eagle S” → przewinąć oś czasu do pomarańczowego markera | „0.93, here it crosses the alert threshold” |
| 1:40 | przycisk „Export evidence · HTML” | „one click exports the evidence report” |
| 1:45 | Alt+Tab do slajdu 4 | — |

Kliknięcie robi osoba od demo, w tempie narratora. Jeśli coś się ładuje dłużej niż 2 sekundy, narrator mówi dalej, a demo przechodzi do następnego kroku.

## Plan B

0. **Zapas w talii:** slajd 3 ma oba zrzuty (Triage, Forensics); jeśli aplikacja zawiedzie, mówimy ten sam tekst na slajdzie.
1. **Brak internetu:** build offline na laptopie (`npm run data:basemap`, potem `npm run build:offline`, serwowanie `out/` lokalnie). Działa bez sieci, z lokalnym podkładem.
2. **Aplikacja się sypie:** 60-sekundowe wideo z tą samą trasą kliknięć, osadzone w slajdzie 3. Narrator mówi ten sam tekst.
3. **Brak laptopa / tylko PDF:** slajd 3 ma wtedy trzy zrzuty zamiast dwóch: [img/ship_panel_context.png](img/ship_panel_context.png), [img/forensics_table.png](img/forensics_table.png), [img/forensics_replay_threshold.png](img/forensics_replay_threshold.png).

## Slajdy zapasowe (tylko na Q&A)

Za slajdem 7, niepokazywane w pitchu. Numery odpowiadają odsyłaczom w tabeli Q&A w [PITCH.md](PITCH.md), sekcja 5.

| # | Nagłówek | Treść | Źródło |
|---|---|---|---|
| B1 | “False alarms, per asset” | Tabela alertów na 100 km na dobę dla obiektów z rejestru; wyróżnione C-Lion1 1.45, Estlink 2 1.61, Balticconnector 10.92; dopisek: 626 z 977 alertów z samego położenia, ograniczone poniżej „high” | [VALIDATION_REPORT.md](VALIDATION_REPORT.md), „Metryka operatora” |
| B2 | “Lead time: a signal, not a promise” | Tabela odtwarzania przyczynowego: 3 z 6 epizodów, 4–9 min przed awarią; dopisek o odtworzonych śladach | jw., „Wyprzedzenie alertu” |
| B3 | “What we miss, and why” | Yi Peng 3 0.32 (dwa punkty z raportów, brak bazy prędkości); Eagle S nad Estlink 2 0.32; Monte Carlo Yi Peng 3: 7% przebiegów | jw., „Benchmarki”, „Wrażliwość” |
| B4 | “Ship-centric vs cable-centric” | Dwie kolumny: Windward / Kpler / MarineTraffic (statek, dane, zamknięty model) vs my (kabel, jawny zamrożony wynik, raport śledczy, dowolne źródło AIS, offline) | [VECTOR_MARITIME_zarys.md](VECTOR_MARITIME_zarys.md) |
| B5 | “Same build, online or air-gapped” | Schemat: pipeline Python → pliki w `public/data/` z sumami kontrolnymi → statyczna aplikacja; Vercel albo dysk w sieci klienta, zero zapytań do internetu | [README.md](../README.md), [next.config.ts](../next.config.ts) |
| B6 | “Track, hail, report” | Co oznacza wynik poza wodami terytorialnymi; system nie udowadnia zamiaru i nie zatrzymuje statków | [TAIKAI_SUMMARY.md](TAIKAI_SUMMARY.md), „Link to Challenge #3” |
| B7 | “Data and licences” | Lista źródeł z licencjami; wyraźnie: TeleGeography i EOX niekomercyjne, tylko demo; w pilocie trasa powykonawcza od klienta | [README.md](../README.md), „Sources” |
| B8 | “Sentinel-2 in a Baltic winter” | Dlaczego warstwą dowodową jest radar: nad Eagle S każda scena miała co najmniej 88% chmur, słońce 7° nad horyzontem | dane z `scripts/sentinel2/`, [benchmarks/SOURCES.md](benchmarks/SOURCES.md) |

## Kolejność pracy nad slajdami

1. Slajdy 1, 3 i 5 (hook, demo, zaufanie): one niosą ocenę. Reszta może być prosta.
2. Wideo zapasowe do slajdu 3.
3. Slajdy 2, 4, 6, 7.
4. Slajdy zapasowe B1–B3 (najbardziej prawdopodobne pytania), potem B4–B8.
5. Próba generalna ze stoperem: slajdy + demo + jedno pytanie z Q&A.
