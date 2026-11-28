# Sentinel-1: echa statków i poziom dowodu

Zarys: [VECTOR_MARITIME_zarys.md](VECTOR_MARITIME_zarys.md), sekcje 4.5 i 5. Poziom dowodu (`evidence_tier`) **nigdy nie zmienia wyniku** (Cable Risk Score); mówi tylko, czym jest potwierdzona pozycja statku.

## Pipeline

```bash
python3 -P scripts/sar/select_scenes.py   # faza 1: config/sar_scenes.json (maks. 6 scen)
python3 -P scripts/sar/detect_ships.py    # faza 2: detekcja, data/derived/sar/*, docs/img/sar_<scena>.png
python3 -P scripts/sar/match_ais.py       # faza 3: public/data/sar_detections.json, evidence_tier w alerts_deck.json
npm run data:manifest
python3 -m unittest discover -s tests/sar -t . -v
```

Kolejność względem reszty: `run_scoring.py` i `benchmark_cards.py` ustawiają `evidence_tier = ais_only`, więc po nich trzeba ponownie uruchomić `match_ais.py`. Parametry są w [config/sar_detection.json](../config/sar_detection.json), a progi wyniku (`scoring_config.json`) zostają nietknięte.

## Źródło pikseli

Sentinel-1 IW GRDH (VV), te same produkty co w CDSE, ale czytane z **Microsoft Planetary Computer** (STAC `sentinel-1-grd`, Cloud-Optimized GeoTIFF):

- czytamy tylko wycinek nad AOI przez HTTP range (np. 3818 × 3766 px po decymacji), nigdy całej sceny (ok. 1,7 GB);
- token SAS jest anonimowy, więc nie trzeba konta;
- dane CDSE z `.env.local` (`CDSE_USER`/`CDSE_PASSWORD`) zostały odrzucone przez serwer logowania (`invalid_grant`), dlatego zamiast Sentinel Hub Process API używamy COG z Planetary Computer.

Dane pokładowe AIS z Sentinel-1C/1D są zastrzeżone i nie są używane.

Licencja: dane Copernicus Sentinel, wolne i otwarte (cytować „contains modified Copernicus Sentinel data [rok]”).

## Metoda

1. **Geokodowanie.** GRD jest w geometrii radaru. Dla wycinka dopasowujemy wielomian 2. stopnia (piksel ↔ lon/lat) do GCP z okolicy. RMS: 12 m (Yi Peng 3) i 53 m (Zatoka Gdańska, wycinek przy krawędzi sceny).
2. **Kalibracja.** sigma0 = DN² / A², gdzie A to LUT `sigmaNought` z `annotation/calibration`. Szumu termicznego nie usuwamy: CA-CFAR porównuje piksel z lokalnym tłem.
3. **Maska lądu.** Natural Earth 1:10m ∪ EMODnet DTM powyżej −2 m, poszerzone o 500 m w morze. Sam Natural Earth mija się z brzegiem o 0,3–1 km: Jurata, Jastarnia i Hel wypadają w nim w morzu, przez co na Helu i falochronach portu powstało 53 fałszywych detekcji. DTM (ten sam co w scoringu) usunął je bez nowego źródła.
4. **Maska konstrukcji stałych.** Farmy wiatrowe i platformy z `traps.geojson` + 200 m. Farma jest poligonem całego obszaru (brak pozycji pojedynczych turbin), więc statek wewnątrz farmy też zostanie pominięty.
5. **CA-CFAR.** Okno ochronne o promieniu 12 px, okno tła 40 px (ok. 240 m / 800 m przy 20 m/px). Pfa = 1e-7, próg z rozkładu gamma o ENL = 4,4, plus próg bezwzględny −12 dB. Piksele maskowane nie wchodzą do tła.
6. **Spójne składowe** (8-sąsiedztwo, min. 3 px): centroid ważony intensywnością, szczyt w dB i długość jako rozpiętość wzdłuż osi głównej. Długość jest **zgrubna**: rozmycie i listki boczne zawyżają ją o kilkadziesiąt do ponad 100 m.
7. **Dopasowanie.** AIS interpolowany na chwilę zdjęcia (przerwa ≤ 600 s, ekstrapolacja ≤ 180 s). Pary w tolerancji 1500 m (przesunięcie azymutalne ruchomych celów), 1:1, najbliższe pierwsze. Wynik:
   - `matched` → statek dostaje `sar_confirmed`;
   - echo bez AIS w buforze obiektu (2 km), przy nagranym AIS w chwili zdjęcia → karta `dark_vessel` (`alerts_deck.sar_dark_cards`);
   - statek AIS bez echa → tylko raport, nigdy oskarżenie;
   - przesunięcie echo ↔ AIS powyżej 1500 m i do 5 km przy zgodnej długości → kandydat `position_integrity_anomaly` z `review_required: true`.

   Trasa odtworzona z niepewnością ≥ tolerancji nie daje `sar_confirmed`: echa w jej promieniu są tylko kandydatami. Scena bez nagranego AIS w chwili zdjęcia jest „detection-only”: echa dostają `unmatched_no_ais` i nikt nie jest nazwany „dark”.

## Wybrane sceny i wynik (28.11.2026)

| Scena | Czas (UTC) | Dlaczego | Echa | Wynik |
| --- | --- | --- | --- | --- |
| `yi_peng_3_20241117T163720` (S1A) | 2024-11-17 16:37 | Jedyny przelot z odtworzoną pozycją Yi Peng 3 w obrysie (+8,6 h od awarii BCS). AIS statku był wtedy wyłączony (luka 15:11–22:41). | 6 | 1 echo w promieniu 25 km od pozycji odtworzonej (4,1 km, ok. 100 m długości). Nie da się go przypisać, bo brak archiwum AIS innych statków. Benchmark zostaje `ais_only`. |
| `demo_gulf_gdansk_20261128T050749` (S1D) | 2026-11-28 05:08 | Przelot nad AOI demo najbliższy nagraniu AIS (6,8 h przed nim), wycinek na redzie Gdańska i Gdyni. | 47 | Detection-only: nagranie AIS zaczyna się o 11:53. 13 ech leży w 2 km od kabla lub rurociągu, ale bez AIS nie są „dark”. |

Bez sceny:
- **Eagle S** i **NewNew Polar Bear**: żaden przelot nie wypada w ±6 h od odtworzonej trasy (najbliższe −30 h i +54 h), więc zostają `ais_only`.
- **Zatoka Fińska (demo)**: jedyne przeloty są 20–31 h od nagrania AIS i pokrywają ≤ 8% AOI.

Wszystkie 2587 statków snapshotu mają `evidence_tier = ais_only`. Popołudniowe przeloty z 28.11 (ok. 16:00 UTC) nie były jeszcze w katalogu, a rejestrator AIS skończył nagranie o 14:59.

Podglądy: [sar_yi_peng_3_20241117T163720.png](img/sar_yi_peng_3_20241117T163720.png), [sar_demo_gulf_gdansk_20261128T050749.png](img/sar_demo_gulf_gdansk_20261128T050749.png).

## Znane fałszywe detekcje

- **Brzeg:** bez DTM 53 detekcje na Helu i falochronach (zob. wyżej). Po masce zostaje kilka ech przy wejściu do Portu Północnego (statki przy nabrzeżu albo falochron).
- **Listki boczne bardzo silnego celu:** cel 36 dB na redzie Gdańska daje krzyż; 2 z 4 ech w promieniu 2 km leżą na osi zasięgu lub azymutu, więc to prawdopodobnie artefakty.
- **Turbiny:** w wycinkach nie było farm z EMODnet; maskowanie sprawdzają tylko testy syntetyczne.
- **Lód, ślady torowe statków:** nie zaobserwowano (listopad, sigma0 morza od −12 do −14 dB).

## Ograniczenia

- Brak AIS z chwili zdjęcia w obu scenach, więc reguły `sar_confirmed`, `dark_vessel` i integralności pozycji są sprawdzone tylko testami (`tests/sar/`), nie na danych.
- Do realnego potwierdzenia trzeba nagrywać AIS w czasie przelotu: przeloty nad Bałtykiem są ok. 04:15–05:55 i 15:40–16:40 UTC.
- Echo bez AIS to także jednostki bez obowiązku AIS, obiekty spoza masek albo clutter, więc karta `dark_vessel` zawsze wymaga weryfikacji.
