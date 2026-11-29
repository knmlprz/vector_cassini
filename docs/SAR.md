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
- dane CDSE z `.env.local` (`CDSE_USER`/`CDSE_PASSWORD`) serwer logowania odrzuca: `invalid_grant`, „Invalid user credentials” (sprawdzone 29.11.2026 o 08:10 UTC). Format pliku jest poprawny (bez cudzysłowów, spacji i znaków ucieczki), więc trzeba zresetować hasło albo dokończyć weryfikację konta na dataspace.copernicus.eu. Do tego czasu zamiast Sentinel Hub Process API używamy COG z Planetary Computer, który ma te same produkty. Katalog CDSE (OData) działa bez logowania i służy do wykrywania scen jeszcze nieobecnych w Planetary Computer.

Dane pokładowe AIS z Sentinel-1C/1D są zastrzeżone i nie są używane.

Licencja: dane Copernicus Sentinel, wolne i otwarte (cytować „contains modified Copernicus Sentinel data [rok]”).

## Metoda

1. **Geokodowanie.** GRD jest w geometrii radaru. Dla wycinka dopasowujemy wielomian 2. stopnia (piksel ↔ lon/lat) do GCP z okolicy. RMS: 12 m (Yi Peng 3) i 53 m (Zatoka Gdańska, wycinek przy krawędzi sceny).
2. **Kalibracja.** sigma0 = DN² / A², gdzie A to LUT `sigmaNought` z `annotation/calibration`. Szumu termicznego nie usuwamy: CA-CFAR porównuje piksel z lokalnym tłem.
3. **Maska lądu.** Natural Earth 1:10m ∪ EMODnet DTM powyżej −2 m, poszerzone o 500 m w morze. Sam Natural Earth mija się z brzegiem o 0,3–1 km: Jurata, Jastarnia i Hel wypadają w nim w morzu, przez co na Helu i falochronach portu powstało 53 fałszywych detekcji. DTM (ten sam co w scoringu) usunął je bez nowego źródła.
4. **Maska konstrukcji stałych.** Farmy wiatrowe i platformy z `traps.geojson` + 200 m. Farma jest poligonem całego obszaru (brak pozycji pojedynczych turbin), więc statek wewnątrz farmy też zostanie pominięty.
5. **CA-CFAR.** Okno ochronne o promieniu 12 px, okno tła 40 px (ok. 240 m / 800 m przy 20 m/px). Pfa = 1e-7, próg z rozkładu gamma o ENL = 4,4, plus próg bezwzględny −12 dB. Piksele maskowane nie wchodzą do tła.
6. **Klatki jednego przelotu.** Przelot w oknie snapshotu daje kilka klatek (ok. 25 s każda). Bierzemy wszystkie klatki z morzem w obszarze demo. Klatka sąsiednia dzieli wycinek z główną, a obszar klatki głównej jest w niej maskowany, więc każde echo liczy się raz.
7. **Spójne składowe** (8-sąsiedztwo, min. 3 px): centroid ważony intensywnością, szczyt w dB i długość jako rozpiętość wzdłuż osi głównej. Długość jest **zgrubna**: rozmycie i listki boczne zawyżają ją o kilkadziesiąt do ponad 100 m.
8. **Dopasowanie.** AIS interpolowany na chwilę zdjęcia (przerwa ≤ 600 s, ekstrapolacja ≤ 180 s, przy dłuższej przerwie od bliższego raportu). Statek stojący (SOG < 1 kn) zachowuje ostatnią pozycję do 60 min: strumień aisstream.io podaje statki na kotwicy rzadko (często 10–50 min przerwy). Pary w tolerancji 1500 m (przesunięcie azymutalne ruchomych celów), 1:1, najbliższe pierwsze. Wynik:
   - `matched` → statek dostaje `sar_confirmed`;
   - echo w zasięgu statku AIS, który nadał w ± 30 min, ale nie ma pozycji w chwili zdjęcia (zasięg = 1500 m + SOG·|Δt|) → `unmatched_ais_ambiguous`: mógł to być ten statek, więc bez karty;
   - scena, w której AIS wyjaśnia mniej niż 50% ech (dopasowane i kandydaci integralności) → niepełny odbiór AIS, echa `unmatched_low_reception`, bez kart;
   - pozostałe echo bez AIS w buforze obiektu (2 km), przy nagranym AIS w chwili zdjęcia → karta `dark_vessel` (`alerts_deck.sar_dark_cards`);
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

### Przelot S1C 29.11, 04:57–04:59 UTC: pierwsze dopasowanie na żywym AIS

Przelot wypada w oknie snapshotu (02:00–06:59 UTC), więc echa porównujemy z tym samym AIS, który widzi aplikacja. Przelot ma 6 klatek; 4 dotykają obszarów demo, a 3 mają w nich morze:

| Scena | Czas (UTC) | Wycinek | Echa | Wynik |
| --- | --- | --- | --- | --- |
| `demo_gulf_gdansk_20261129T045926` | 04:59:38 | reda Gdańska i Gdyni (klatka pokrywa 72% wycinka) | 47 | 34 dopasowane, 9 niejednoznacznych, 4 bez AIS (2 przy obiekcie → karty). AIS wyjaśnia 72% ech. |
| `demo_gulf_gdansk_20261129T045901` | 04:59:13 | ten sam wycinek, reszta (klatka sąsiednia, obszar 045926 zamaskowany) | 1 | 1 dopasowane. |
| `demo_gulf_finland_20261129T045746` | 04:57:58 | wejście do Zatoki Fińskiej (22,0–23,5°E) | 16 | 1 dopasowane, 13 niejednoznacznych, 2 bez AIS. AIS wyjaśnia 6% ech → **niepełny odbiór**, bez kart. |
| (`…T045721`) | 04:57:33 | – | – | W obszarze demo tylko ląd; pominięta. |

Co to sprawdza na prawdziwych danych:

- **`sar_confirmed`:** 36 statków (35 w Zatoce Gdańskiej, 1 w Zatoce Fińskiej). Przesunięcie echo ↔ AIS: mediana 56 m, 33 z 36 do 150 m, maksimum 318 m (płynący statek, przesunięcie azymutalne). Na redzie Gdańska **każdy** z 35 statków AIS w obserwowanym obszarze ma echo (`ais_without_detection = 0`). Wycinki obrazu na kartach statków (`public/data/sar_chips/`) pokazują kadłub pod krzyżem pozycji AIS.
- **`dark_vessel`:** 2 karty, obie przy rurociągach w Zatoce Gdańskiej i obie z flagą „do weryfikacji”. To słabe echa (szczyt −5,6 i −5,0 dB, zgrubnie 108 m i 60 m): jedno 56 m od końca rurociągu EMODnet w Zatoce Puckiej, drugie 512 m od gazociągu. Bardziej prawdopodobne są mała jednostka bez obowiązku AIS, oznakowanie albo clutter niż duży kadłub. Żadnej z kart nie przedstawiamy jako statku ukrywającego AIS. Dwa silne, wydłużone echa przy wejściu do Portu Północnego (ok. 625 m i 348 m; na wycinkach wyglądają na liniowe konstrukcje) są niejednoznaczne: leżą 1,4–2,6 km od statku, którego pozycji w chwili zdjęcia nie znamy.
- **Kontrola pozycji AIS z echem (`position_integrity_anomaly`):** 0 kandydatów. Reguła działała na żywych danych (szukała statków bez echa w promieniu 1,5–5 km od ech bez AIS), ale nie znalazła żadnej pary o zgodnej długości.

Dwie poprawki reguł wynikły z tych scen (`config/sar_detection.json` 0.3.0; progi wyniku w `scoring_config.json` nietknięte):

1. **Statek na kotwicy.** Pierwsze uruchomienie (reguły 0.2.0) dało tylko 12 dopasowań w Zatoce Gdańskiej i 8 kart „dark”. Na 141 statków, które nadały w wycinku w ± 15 min, 90 nie miało pozycji w chwili zdjęcia, bo przerwa między raportami przekraczała 600 s. Echa bez AIS leżały 5–130 m od ostatniego raportu statku na kotwicy (SOG 0–0,7 kn) sprzed 10–55 minut. Reguła statku stojącego (wyżej, pkt 8) dała 34 dopasowania. Pozycję trzymamy tylko wtedy, gdy kolejny raport temu nie przeczy (przesunięcie ≤ 500 m), żeby nie przypisać echa statkowi z wleczoną kotwicą. Statek bez pozycji w chwili zdjęcia trafia do puli niejednoznacznych.
2. **Odbiór AIS.** W Zatoce Fińskiej silne echa (do ok. 300 m, do 25,7 dB) leżą na torze wodnym, a w promieniu 10 km od nich w ± 30 min nadało 0–5 statków. Pierwsze uruchomienie wystawiło tam 6 kart „dark”. To obraz zasięgu odbiorników naziemnych strumienia, nie floty cieni, dlatego scena z niskim udziałem wyjaśnionych ech nie wystawia kart.

### Sceny starsze

| Scena | Czas (UTC) | Dlaczego | Echa | Wynik |
| --- | --- | --- | --- | --- |
| `yi_peng_3_20241117T163720` (S1A) | 2024-11-17 16:37 | Jedyny przelot z odtworzoną pozycją Yi Peng 3 w obrysie (+8,6 h od awarii BCS). AIS statku był wtedy wyłączony (luka 15:11–22:41). | 6 | 1 echo w promieniu 25 km od pozycji odtworzonej (4,1 km, ok. 100 m długości). Nie da się go przypisać, bo brak archiwum AIS innych statków. Benchmark zostaje `ais_only`. |
| `demo_gulf_gdansk_20261128T161920` (S1D) | 2026-11-28 16:19 | `recording`: 9,7 h przed snapshotem, w ciągłym nagraniu. Klatka pokrywa tylko wschodni skraj AOI (19,08–19,80°E). | 8 | `no_reception_in_subset`: w wycinku żaden statek nie nadał raportu w ± 15 min (wody przy Kaliningradzie). Bez odbioru nikt nie jest „dark”. |
| `demo_gulf_gdansk_20261128T050749` (S1D) | 2026-11-28 05:08 | `none`: przed startem rejestratora; reda Gdańska i Gdyni. | 47 | Detection-only (test clutteru przy brzegu). |

Bez sceny:
- **Eagle S** i **NewNew Polar Bear**: żaden przelot nie wypada w ±6 h od odtworzonej trasy (najbliższe −30 h i +54 h), więc zostają `ais_only`.

W UI (tryb Triage) pokazujemy tylko sceny z AIS snapshotu w chwili zdjęcia: warstwę „Sentinel-1 echoes (snapshot)” (echo dopasowane, echo bez AIS przy obiekcie, echo niejednoznaczne, echo niewyjaśnione; przerywana linia echo → pozycja AIS w chwili zdjęcia; ramka wycinka, pomarańczowa przy niepełnym odbiorze), sekcję „Radar echoes without AIS” w Triage i wycinek radarowy na karcie statku. Sceny z innych chwil zostają w tym raporcie, bo mapa pokazuje chwilę snapshotu.

Podglądy: [sar_demo_gulf_gdansk_20261129T045926.png](img/sar_demo_gulf_gdansk_20261129T045926.png), [sar_demo_gulf_gdansk_20261129T045901.png](img/sar_demo_gulf_gdansk_20261129T045901.png), [sar_demo_gulf_finland_20261129T045746.png](img/sar_demo_gulf_finland_20261129T045746.png), [sar_yi_peng_3_20241117T163720.png](img/sar_yi_peng_3_20241117T163720.png), [sar_demo_gulf_gdansk_20261128T161920.png](img/sar_demo_gulf_gdansk_20261128T161920.png), [sar_demo_gulf_gdansk_20261128T050749.png](img/sar_demo_gulf_gdansk_20261128T050749.png).

### Przelot popołudniowy (ok. 15:40–16:40 UTC)

Rejestrator nagrywa bez przerwy, więc popołudniowy przelot 29.11 będzie miał AIS (`ais_coverage = recording`). Jeśli pitch jest po nim:

```bash
# najpierw skopiuj surowe godziny AIS z Raspberry Pi do data/ais/raw (rsync, zob. scripts/ais/README.md)
python3 -P scripts/sar/select_scenes.py   # przelot trafia do config/sar_scenes.json (albo do pending, jeśli PC go jeszcze nie ma)
python3 -P scripts/sar/detect_ships.py
python3 -P scripts/sar/match_ais.py
npm run data:manifest
```

Taka scena pokazuje inną chwilę niż snapshot (06:59 UTC), więc jej dopasowania i karty trafiają tylko do raportu sceny, bez zmiany `evidence_tier` i bez warstwy na mapie. Żeby pokazać ją w UI, trzeba by przebudować snapshot AIS wokół przelotu (`scripts/ais/build_snapshot.py`) i przeliczyć wynik.

## Znane fałszywe detekcje

- **Brzeg:** bez DTM 53 detekcje na Helu i falochronach (zob. wyżej). Po masce zostaje kilka ech przy wejściu do Portu Północnego (statki przy nabrzeżu albo falochron).
- **Listki boczne bardzo silnego celu:** cel 36 dB na redzie Gdańska daje krzyż; 2 z 4 ech w promieniu 2 km leżą na osi zasięgu lub azymutu, więc to prawdopodobnie artefakty.
- **Turbiny:** w wycinkach nie było farm z EMODnet; maskowanie sprawdzają tylko testy syntetyczne.
- **Lód, ślady torowe statków:** nie zaobserwowano (listopad, sigma0 morza od −12 do −14 dB).

## Ograniczenia

- Reguły `sar_confirmed` i `dark_vessel` są sprawdzone na prawdziwych danych tylko na jednym przelocie (29.11, 04:58 UTC) i dwóch akwenach. Reguła integralności pozycji działała, ale nie dała żadnego kandydata, więc przypadek pozytywny sprawdzają tylko testy (`tests/sar/`).
- Jakość odbioru AIS oceniamy na całej scenie (udział wyjaśnionych ech). Jedna scena może mieć dobrze i słabo pokryte fragmenty; wtedy karty z gorszego fragmentu trzeba czytać ostrożniej.
- Wycinki na kartach są w geometrii radaru (północ wskazuje strzałka) i mają piksel ok. 20 m: pokazują kadłub jako kilka–kilkanaście pikseli, nie sylwetkę statku.
- Przeloty nad Bałtykiem są ok. 04:15–05:55 i 15:40–16:40 UTC. Rejestrator nagrywa bez przerwy od 28.11 12:49 UTC, więc każdy kolejny przelot ma AIS (o ile odbiorniki widzą dany wycinek).
- Echo bez AIS to także jednostki bez obowiązku AIS, obiekty spoza masek albo clutter, więc karta `dark_vessel` zawsze wymaga weryfikacji.
