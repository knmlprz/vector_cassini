# Sentinel-1: echa statków i poziom dowodu

Zarys: [VECTOR_MARITIME_zarys.md](VECTOR_MARITIME_zarys.md), sekcje 4.5 i 5. Poziom dowodu (`evidence_tier`) **nigdy nie zmienia wyniku** (Cable Risk Score); mówi tylko, czym jest potwierdzona pozycja statku.

## Pipeline

```bash
python3 -P scripts/sar/select_scenes.py   # faza 1: config/sar_scenes.json (maks. 10 scen)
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

## Wybór scen: pokrycie AIS

`select_scenes.py` przypisuje każdej scenie demo `ais_coverage`:

| `ais_coverage` | Kiedy | Co daje |
| --- | --- | --- |
| `snapshot` | chwila zdjęcia w oknie snapshotu (± ekstrapolacja) | pełne dopasowanie; `sar_confirmed` i integralność pozycji trafiają do `evidence_tier` statków |
| `recording` | poza snapshotem, ale w ciągłym nagraniu rejestratora (`data/ais/raw`, godziny t ± 15 min) | dopasowanie do AIS z surowych plików; wyniki i karty `dark_vessel` tylko w raporcie sceny, **bez** zmiany `evidence_tier` (inna chwila niż snapshot) |
| `none` | brak AIS w chwili zdjęcia | detection-only (test clutteru), najwyżej jedna na okno, do 24 h od snapshotu |

Na okno demo: do 3 przelotów z AIS (najpierw `snapshot`), plus najwyżej jeden `none`. Z przelotu bierzemy jedną klatkę, tę, która najlepiej pokrywa wycinek. Przeloty obecne już w katalogu CDSE, ale jeszcze nie w Planetary Computer (opóźnienie rzędu kilku godzin), trafiają do `windows[].pending`; wystarczy ponownie uruchomić skrypt.

`match_ais.py` sprawdza dwa warunki, zanim uzna AIS za pokrycie:
- **ciągłość strumienia:** dla `recording` żadna przerwa między wiadomościami w t ± 15 min nie może przekraczać 30 s (`recording_gap_s`);
- **zasięg odbiorników:** co najmniej jeden statek musi nadać raport z wnętrza wycinka w t ± 15 min. Bez tego scena dostaje `no_reception_in_subset` i jest detection-only. Ciągły strumień nie znaczy, że naziemne odbiorniki widzą ten fragment morza (np. wody przy Kaliningradzie).

## Wybrane sceny i wynik (29.11.2026)

| Scena | Czas (UTC) | Dlaczego | Echa | Wynik |
| --- | --- | --- | --- | --- |
| `yi_peng_3_20241117T163720` (S1A) | 2024-11-17 16:37 | Jedyny przelot z odtworzoną pozycją Yi Peng 3 w obrysie (+8,6 h od awarii BCS). AIS statku był wtedy wyłączony (luka 15:11–22:41). | 6 | 1 echo w promieniu 25 km od pozycji odtworzonej (4,1 km, ok. 100 m długości). Nie da się go przypisać, bo brak archiwum AIS innych statków. Benchmark zostaje `ais_only`. |
| `demo_gulf_gdansk_20261128T161920` (S1D) | 2026-11-28 16:19 | `recording`: 9,7 h przed snapshotem, w ciągłym nagraniu (25 168 wiadomości w ± 15 min, największa przerwa 2,3 s). Klatka pokrywa tylko wschodni skraj AOI, więc wycinek automatyczny: 19,08–19,80°E, 54,57–55,20°N. | 8 | `no_reception_in_subset`: w wycinku żaden statek nie nadał raportu w ± 15 min (wody przy Kaliningradzie, poza zasięgiem odbiorników strumienia). 8 ech (40–258 m) to to, czego naziemny AIS tu nie widzi; bez odbioru nikt nie jest „dark”. |
| `demo_gulf_gdansk_20261128T050749` (S1D) | 2026-11-28 05:08 | `none`: 20,9 h przed snapshotem, przed startem rejestratora; wycinek na redzie Gdańska i Gdyni (klatka pokrywa 74% wycinka). | 47 | Detection-only (test clutteru przy brzegu). 13 ech leży w 2 km od kabla lub rurociągu, ale bez AIS nie są „dark”. |

Bez sceny:
- **Eagle S** i **NewNew Polar Bear**: żaden przelot nie wypada w ±6 h od odtworzonej trasy (najbliższe −30 h i +54 h), więc zostają `ais_only`.
- **Zatoka Fińska (demo)**: w Planetary Computer jest tylko przelot z 28.11 16:20, który pokrywa 1% AOI.

Oczekujące (są w CDSE, jeszcze nie w Planetary Computer): przelot S1C z **29.11 04:57–04:59 UTC**, czyli w oknie snapshotu (02:00–06:59). Klatka `20261129T045926` pokrywa 72% wycinka Gdańsk/Gdynia, a `20261129T045746` obejmuje zachodnie wejście do Zatoki Fińskiej (22,0–23,5°E). To będą pierwsze sceny z `ais_coverage = snapshot`, czyli pierwsze prawdziwe `sar_confirmed`. Po ich udostępnieniu wystarczy ponowić pipeline (`select_scenes.py` → `detect_ships.py` → `match_ais.py` → `npm run data:manifest`).

Na razie wszystkie 2533 statki snapshotu mają `evidence_tier = ais_only`.

Podglądy: [sar_yi_peng_3_20241117T163720.png](img/sar_yi_peng_3_20241117T163720.png), [sar_demo_gulf_gdansk_20261128T161920.png](img/sar_demo_gulf_gdansk_20261128T161920.png), [sar_demo_gulf_gdansk_20261128T050749.png](img/sar_demo_gulf_gdansk_20261128T050749.png).

## Znane fałszywe detekcje

- **Brzeg:** bez DTM 53 detekcje na Helu i falochronach (zob. wyżej). Po masce zostaje kilka ech przy wejściu do Portu Północnego (statki przy nabrzeżu albo falochron).
- **Listki boczne bardzo silnego celu:** cel 36 dB na redzie Gdańska daje krzyż; 2 z 4 ech w promieniu 2 km leżą na osi zasięgu lub azymutu, więc to prawdopodobnie artefakty.
- **Turbiny:** w wycinkach nie było farm z EMODnet; maskowanie sprawdzają tylko testy syntetyczne.
- **Lód, ślady torowe statków:** nie zaobserwowano (listopad, sigma0 morza od −12 do −14 dB).

## Ograniczenia

- Żadna z obecnych scen nie ma AIS w wycinku w chwili zdjęcia, więc reguły `sar_confirmed`, `dark_vessel` i integralności pozycji są na razie sprawdzone tylko testami (`tests/sar/`). Zmienią to sceny z 29.11 około 04:58 (oczekujące).
- Przeloty nad Bałtykiem są ok. 04:15–05:55 i 15:40–16:40 UTC. Rejestrator nagrywa bez przerwy od 28.11 12:49 UTC, więc każdy kolejny przelot ma AIS (o ile odbiorniki widzą dany wycinek).
- Echo bez AIS to także jednostki bez obowiązku AIS, obiekty spoza masek albo clutter, więc karta `dark_vessel` zawsze wymaga weryfikacji.
