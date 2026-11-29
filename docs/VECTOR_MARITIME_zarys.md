# V.E.C.T.O.R. Maritime: pełny zarys projektu

CASSINI Hackathon, Warszawa, 27–29.11.2026 · Wyzwanie #3: Countering transnational crime and terrorism with space data
Stan na: 28.11.2026

---

## 0. W jednym zdaniu

V.E.C.T.O.R. Maritime wskazuje statki, które zachowują się nad kablami i rurociągami na dnie Bałtyku tak jak statki, które je już zrywały, a po awarii pomaga ustalić, który statek ją spowodował. Wynik jest jawny, odtwarzalny i działa offline.

Czego system nie robi: nie widzi kotwicy pod wodą, nie udowadnia zamiaru i nie zatrzymuje statku. Wskazuje, kogo sprawdzić, i daje materiał dowodowy.

---

## 1. Problem i dlaczego teraz

Od 2023 roku na Bałtyku powtarza się ten sam schemat: statek handlowy ciągnie kotwicę po dnie i przerywa infrastrukturę.

| Data | Statek | Co uszkodzono | AIS |
|---|---|---|---|
| 25.12.2024 | Eagle S | Estlink 2 i cztery kable telekomunikacyjne; kotwica ciągnięta ok. 60 mil | włączony |
| 17–18.11.2024 | Yi Peng 3 | kabel Szwecja–Litwa i C-Lion1 (Finlandia–Niemcy) | wyłączony |
| 10.2023 | NewNew Polar Bear | gazociąg Balticconnector i kable | włączony |

Wnioski dla produktu:
- **Sygnaturą jest zachowanie, a nie brak sygnału.** Dwa z trzech statków miały włączony AIS, więc samo wykrywanie „ciemnych statków” pominęłoby większość incydentów.
- **Najtrudniejsze jest ustalenie, kto i kiedy.** Śledczy mają problem z udowodnieniem zamiaru, a uszkodzenia bywają wykrywane z opóźnieniem.

**Dlaczego właśnie teraz kupią (dyrektywa CER):** państwa UE miały wskazać podmioty krytyczne do 17.07.2026. Wskazany podmiot ma 9 miesięcy na ocenę ryzyka. Dla operatora powiadomionego w lipcu 2026 daje to termin oceny ryzyka 17.04.2027, a pełnej zgodności 17.05.2027. Operatorzy kabli, sieci przesyłowych i energetyki morskiej muszą w najbliższych miesiącach udokumentować zagrożenia od statków przy swoich trasach.

---

## 2. Produkt: co widzi użytkownik

1. **Wybór misji.** Tryb (Triage albo Forensics) w nagłówku i chroniony obiekt w nagłówku listy. Demo startuje od jednego kabla (C-Lion1, `DEFAULT_ASSET`), a „All Baltic” jest opcją na liście. Response Fit (rola i jednostki reagowania) jest poza interfejsem demo; zob. 4.10.
2. **Triage Deck.** Karta alertu pokazuje:
   - podgląd mapy;
   - Cable Risk Score i poziom dowodu;
   - wykres wymiarów wyniku;
   - uzasadnienie prostym językiem;
   - Sensor Blind Spots.

   Decyzje: **DISPATCH** (eksport GeoJSON i zalecane akcje), **DEFER** (monitoruj), **FALSE ALARM** (zapis jako lokalna pułapka).
3. **Mapa taktyczna Bałtyku.** Kable i rurociągi, strefy zasięgu kotwicy według głębokości, pułapki (kotwicowiska, farmy wiatrowe, tory podejściowe), mapa ciepła ryzyka, klikalne alerty.
4. **Tryb śledczy (Cable Cut Forensics).** Wybierasz kabel, odcinek i okno czasowe awarii. System wypisuje statki, które przecięły ten odcinek, posortowane według sygnatury ciągnięcia kotwicy, i eksportuje raport. W demo: powtórka Eagle S.
5. **Walidacja i ograniczenia.** Tabela benchmarków i pułapek, zamrożone progi z hashem commita, źródła danych, ekran „Limitations & Future Scaling” z etykietami Live in demo / Pilot-ready / Roadmap.

W nagłówku zawsze: **„Snapshot z [data, godzina UTC]”**. Nigdy „live”.

---

## 3. Architektura

```
            ŹRÓDŁA DANYCH                       PIPELINE (Python, offline)                 APLIKACJA (statyczna)
 ┌──────────────────────────────┐      ┌─────────────────────────────────────┐      ┌──────────────────────────┐
 │ aisstream.io (nagrany WS)    │─────▶│ 1. ingest + czyszczenie AIS         │      │ Next.js + TypeScript     │
 │ DMA / trasy odtworzone       │─────▶│ 2. trajektorie na statek            │      │ Tailwind, Leaflet,       │
 │ EMODnet Bathymetry           │─────▶│ 3. cechy kotwicy + integralność     │      │ Recharts, Vitest         │
 │ EMODnet Human Activities     │─────▶│ 4. Cable Risk Score (zamrożony)     │─────▶│                          │
 │ Sentinel-1 GRD (okna)        │─────▶│ 5. detekcja ech SAR + dopasowanie   │ pliki│ Triage Deck              │
 │ Copernicus Marine (fale)     │─────▶│ 6. poziom dowodu                    │ JSON │ w przeglądarce           │
 │ pułapki (ręczne poligony)    │─────▶│ 7. walidacja benchmarki / pułapki   │      │ Tryb śledczy w przegl.   │
 └──────────────────────────────┘      │ 8. eksport do public/data/          │      │ Vercel (demo) albo       │
                                       └─────────────────────────────────────┘      │ build offline dla służb  │
                                                                                    └──────────────────────────┘
```

Zasady:
- **Zero backendu.** Brak bazy danych i serwera API. Ten sam statyczny build działa na Vercelu i offline w sieci klienta.
- **Wynik naukowy jest zamrożony w pipeline**, a wynik operacyjny liczy się w przeglądarce i nigdy go nie zmienia.
- **Pre-rejestracja.** `scoring_config.json` jest commitowany przed uruchomieniem walidacji, a hash commita jest widoczny w aplikacji.
- **Sensor-agnostic.** Każde nowe źródło (komercyjny SAR, satelitarny AIS, AIS z Sentinela-1) to nowy dostawca dowodu, a nie zmiana architektury.

### Kontrakt danych (`public/data/`)
| Plik | Zawartość |
|---|---|
| `alerts_deck.json` | karty alertów: statek, pozycja, wymiary wyniku, poziom dowodu, uzasadnienie, blind spots |
| `scan_grid.bin` | siatka ryzyka Bałtyku do mapy ciepła |
| `cables.geojson` | kable i rurociągi z buforem |
| `traps.geojson` | kotwicowiska, farmy wiatrowe, tory podejściowe |
| `tracks/*.json` | trajektorie do trybu śledczego (z flagą `reconstructed`) |
| `sea_state.json` | stan morza dla snapshotu |
| `validation_report.json` | wyniki benchmarków i pułapek |
| `scoring_config.json` | zamrożone progi i wagi |
| `manifest.json` | źródła, daty, czas snapshotu, hash commita, licencje |

Od pierwszej godziny działa realistyczny mock w tym samym formacie, więc UI nie czeka na pipeline.

---

## 4. Komponenty: dane, dokładność, co robimy, ograniczenia

### 4.1 Ruch statków (AIS)
- **Dane:**
  - **aisstream.io**: darmowy strumień WebSocket z kluczem API, bez REST i bez historii; nagrywamy go sami;
  - **duński urząd morski (DMA)**: archiwum tylko dla wód duńskich, wymaga wniosku, może być płatne;
  - **benchmarki**: trasy odtworzone z publicznych raportów.
- **Dokładność:** pozycja z GPS statku (zwykle metry do kilkudziesięciu metrów). Duże statki nadają co kilka sekund w ruchu i co kilka minut na kotwicy.
- **Ograniczenia:**
  - AIS można wyłączyć albo sfałszować;
  - małe łodzie często nie mają AIS;
  - kurs dziobu bywa pusty;
  - brak dostępnej historii dla Zatoki Fińskiej.
- **Przyszłość:** satelitarny AIS z globalną historią (płatny); AIS z pokładu Sentinela-1C/1D (zastrzeżony, dostęp tylko dla podmiotów wskazanych przez państwa).

### 4.2 Kable i rurociągi
- **Dane:** EMODnet Human Activities, uzupełnione przez Submarine Cable Map (licencja do sprawdzenia).
- **Dokładność:** trasy są poglądowe, a rzeczywisty kabel może leżeć setki metrów od linii.
- **Ograniczenia:** nie znamy dokładnego położenia, zakopania ani osłon.
- **Przyszłość / pilot:** klient wgrywa trasę powykonawczą (as-laid) z dokładnością do metrów, która zostaje u niego.

### 4.3 Głębokość i zasięg kotwicy
- **Dane:** EMODnet Bathymetry, siatka ok. 115 m.
- **Co robimy:** strefy, w których kotwica może sięgnąć dna, z progiem zależnym od wielkości statku (z wymiarów w AIS).
- **Ograniczenia:**
  - długość łańcucha konkretnego statku jest nieznana, a próg jest założeniem zapisanym w konfiguracji;
  - lokalnej rzeźby dna siatka nie pokaże.

### 4.4 Wykrywanie ciągnięcia kotwicy (rdzeń)
Cechy z AIS:
1. spadek prędkości względem normalnej dla tego statku lub toru, przy trwającym ruchu;
2. rozjazd kursu dziobu i kursu nad dnem (tylko gdy kurs dziobu jest w danych);
3. długość odcinka przebytego z obniżoną prędkością nad buforem kabla na płytkiej wodzie;
4. nieregularne wahania prędkości (tylko przy gęstym AIS).

- **Co robimy:** cechy 1 i 3 wszędzie, także na trasach odtworzonych. Cechy 2 i 4 tylko na prawdziwym, gęstym AIS; w przeciwnym razie „brak danych”, bez zerowania wyniku. Raport zapisuje, które cechy policzono na prawdziwych danych, a które na trasie odtworzonej.
- **Ograniczenia:**
  - to wnioskowanie z zachowania, a nie obserwacja kotwicy;
  - sztorm daje podobny obraz, stąd kontekst stanu morza;
  - trzy benchmarki to za mało na statystyczną skuteczność.

### 4.5 Radar satelitarny Sentinel-1
- **Dane:** sceny IW GRD z Copernicus Data Space Ecosystem, piksel 10 m. Dostępność w trybie prawie rzeczywistym: do 3 godzin po przelocie w najgorszym przypadku, cel 1 godzina. Przy dwóch satelitach rewizyta wynosi około doby w większości regionów, a na wysokich szerokościach mniej.
- **Co robimy:** tylko w zdefiniowanych oknach (daty benchmarków i dzień demo):
  - wykrywanie jasnych ech na wodzie (CFAR);
  - dopasowanie do AIS z tej samej chwili;
  - poziom dowodu „potwierdzony radarem” albo „ciemny statek”.
- **Ograniczenia:**
  - małe łodzie mogą zniknąć, zwłaszcza przy fali;
  - płynący statek jest na obrazie przesunięty (nawet o kilkaset metrów), więc porównanie z AIS wymaga szerokiej tolerancji;
  - echo nie identyfikuje statku;
  - to zdjęcie chwili, a nie śledzenie.
- **Przyszłość / pilot:**
  - zlecenie zdjęcia wysokiej rozdzielczości (ICEYE, do 25 cm; Copernicus Contributing Mission od 2021, więc dla europejskich organizacji publicznych przez Copernicus, dla firm komercyjnie);
  - konstelacje IRIDE.

### 4.6 Stan morza
- **Dane:** Copernicus Marine Service (fale, wiatr, prądy dla Bałtyku). Rozdzielczość i krok czasowy do sprawdzenia w katalogu.
- **Co robimy:** blind spots (wysoka fala oznacza, że radar gubi małe łodzie), kontekst alertu. W pilocie także Response Fit.
- **Ograniczenia:** to dane modelowe dla obszaru, a nie pomiar przy statku.

### 4.7 Pułapki
- **Dane:**
  - farmy wiatrowe i platformy z EMODnet;
  - kotwicowiska Gdańska i Gdyni narysowane ręcznie z publicznych informacji portowych;
  - kutry rozpoznawane po typie statku w AIS (kategoria „ryzyko przypadkowe”, a nie sabotaż).
- **Ograniczenia:** granice kotwicowisk są przybliżone, a kutry bez AIS są niewidoczne.
- **Produkt:** każde FALSE ALARM dopisuje lokalną pułapkę klienta.

### 4.8 Integralność pozycji
- **Co robimy:**
  - zawsze: niemożliwe skoki pozycji, oznaczane jako „anomalia integralności pozycji”, a nie od razu „spoofing”;
  - w oknach SAR: rozbieżność pozycji AIS i echa poza tolerancją.
- **Ograniczenia:** skoki biorą się też z błędów danych (zdublowane numery MMSI, złe znaczniki czasu).
- **Roadmap:** wzorce „kręgów”, mapy zagłuszania GNSS.

### 4.9 Galileo
- **Prawda:** obliczeniowo nic z Galileo nie robimy, bo do OSNMA potrzebny jest odbiornik.
- **Rola:** architektura docelowa. Własne jednostki i drony nawigują z uwierzytelnionym Galileo OSNMA, więc są odporne na fałszowanie, które system wykrywa u innych. Eksport DISPATCH zawiera wymóg OSNMA.
- **Etykieta:** Pilot-ready.

### 4.10 Response Fit (Pilot-ready, poza interfejsem demo)
- **Status:** silnik w `lib/response/` jest gotowy i przetestowany, ale UI demo go nie pokazuje, żeby demo zamykało się w jednym scenariuszu.
- **Co robi:** w przeglądarce liczy, czy wybrana jednostka zdąży i może działać:
  - odległość;
  - prędkość jednostki;
  - limity stanu morza;
  - dzień lub noc.
- **Ograniczenia:** parametry jednostek to założenia w konfiguracji, a pozycje baz są umowne.

### 4.11 Tryb śledczy
- **Co robimy:**
  - trasy AIS przecinające bufor w oknie awarii;
  - cechy z 4.4 i ranking statków;
  - okno SAR, jeśli było;
  - eksport raportu.
- **Ograniczenia:**
  - działa tylko tam, gdzie jest historia AIS;
  - ciemny statek jest widoczny tylko przy przelocie Sentinela;
  - Eagle S w demo to trasa odtworzona, oznaczona w UI.

---

## 5. Model wyników

1. **Cable Risk Score (zamrożony, Python).** Średnia geometryczna z podłogą 0.01, liczona tylko z wymiarów zawsze dostępnych:
   - bliskość kabla;
   - zasięg kotwicy;
   - anomalia zachowania z AIS;
   - odległość od pułapek.

   Pułapka zeruje wynik.
2. **Poziom dowodu (nie mnożnik):**
   - tylko AIS;
   - potwierdzony radarem;
   - ciemny statek;
   - anomalia integralności pozycji.

   Podnosi pewność, a jego brak nie zeruje wyniku.
3. **Response Fit (przeglądarka, Pilot-ready).** Operacyjna wykonalność reakcji; nie zmienia wyniku naukowego. Poza interfejsem demo.

Typ statku rozdziela kategorie: kuter trałujący nad kablem to „ryzyko przypadkowe”, a statek handlowy z obniżoną prędkością nad kablem to „anomalia zachowania”.

---

## 6. Walidacja

| Typ | Przypadek | Oczekiwany wynik |
|---|---|---|
| Benchmark | Eagle S, Estlink 2 (12.2024) | wysoki |
| Benchmark | Yi Peng 3, C-Lion1 (11.2024) | wysoki, poziom dowodu „ciemny statek” tylko jeśli był przelot SAR |
| Benchmark | NewNew Polar Bear, Balticconnector (10.2023) | wysoki |
| Pułapka | kotwicowiska Gdańska i Gdyni | niski |
| Pułapka | farmy wiatrowe i platformy | niski |
| Pułapka | tory podejściowe do portów | niski |
| Pułapka | kutry z AIS | kategoria „ryzyko przypadkowe” |
| Pułapka | snapshot z normalnego ruchu | odsetek alertów wysokich jako miara fałszywych alarmów |

Zasady:
- progi są zamrożone przed walidacją;
- raport pokazuje, które cechy policzono na prawdziwym AIS;
- nie podajemy „skuteczności”, tylko „zgodność z 3 znanymi incydentami i liczbę alertów na normalnym ruchu”.

---

## 7. Trzy warstwy możliwości (ekran „Limitations & Future Scaling” i pitch)

| Live in demo (działa dziś) | Pilot-ready (istnieje, podpinamy u klienta) | Roadmap (2027+) |
|---|---|---|
| Cable Risk Score z AIS (cechy 1 i 3 wszędzie, 2 i 4 gdzie są dane) | zlecenie zdjęcia ICEYE (przez Copernicus dla służb, komercyjnie dla firm) | gęstsze konstelacje radarowe (ICEYE, IRIDE) |
| anomalia integralności pozycji | AIS z pokładu Sentinela-1C/1D dla uprawnionych podmiotów | przetwarzanie danych na pokładzie satelitów, krótszy czas od przelotu do alertu |
| Sentinel-1 w oknach benchmarków i dnia demo | satelitarny AIS z pełną historią | wzorce fałszowania GNSS i mapy zagłuszania |
| stan morza z Copernicus Marine | trasy powykonawcze kabli od klienta | alerty na żywo, integracja z systemami dowodzenia |
| tryb śledczy na trasach odtworzonych | zalecane akcje: wywołanie przez VTS lub Straż Graniczną, dron USV, Galileo OSNMA | kolejne akweny: Morze Północne |
| pętla FALSE ALARM, snapshot z datą | build offline w sieci klienta | przeładunki ship-to-ship (ten sam silnik) |

---

## 8. Biznes

| Klient | Co kupuje | Model |
|---|---|---|
| operatorzy kabli i rurociągów (np. PSE, telekomy) | stały triage nad własnymi trasami, materiał do oceny ryzyka CER | abonament za chroniony kilometr |
| operatorzy farm wiatrowych (np. Baltic Power, PGE, Ørsted) | ochrona kabli eksportowych i obiektów | abonament za obiekt |
| ubezpieczyciele morscy | raport po incydencie, ocena ryzyka tras | opłata za raport śledczy |
| Marynarka Wojenna, Straż Graniczna, Frontex | wersja offline, eksport do systemów dowodzenia | licencja on-premise, pilotaż |

**Konkurencja:** Windward (pisze już do operatorów kabli o dyrektywie CER), Kpler/MarineTraffic, Global Fishing Watch. Nie mówimy, że nikt tego nie robi.

**Nasza przewaga:**
- patrzymy od strony kabla, a nie od strony statku: „kto jest nad moim kilometrem 34”;
- wynik da się obronić przed sądem i ubezpieczycielem: jawna formuła, zamrożone progi, jawne benchmarki i pułapki, odtwarzalny raport;
- tryb śledczy po awarii jako osobny produkt;
- dane UE i praca offline, czyli suwerenność danych dla służb;
- nie konkurujemy danymi, tylko decyzją: przyjmujemy dowolne źródło AIS, także to, które klient już kupuje.

---

## 9. Ograniczenia zbiorczo i jak o nich mówić

| Ograniczenie | Jak to mówimy |
|---|---|
| brak satelity na żywo | „Ciągłość daje AIS, a satelita co mniej więcej dobę robi niezależny audyt. Szybsze sensory podpinamy bez zmiany architektury.” |
| AIS można wyłączyć | „Dlatego radar w oknach przelotu i poziom dowodu ‘ciemny statek’.” |
| trasy kabli są poglądowe | „W pilocie klient wgrywa trasę powykonawczą; dane zostają u niego.” |
| benchmarki odtworzone, tylko trzy | „Progi zamrożone przed sprawdzeniem; pokazujemy zgodność, a nie wymyśloną skuteczność.” |
| nie widzimy kotwicy | „Wskazujemy, kogo sprawdzić. Dowód fizyczny daje kontrola w porcie, tak jak przy Eagle S.” |
| prawo morza | „Poza wodami terytorialnymi wynik oznacza: śledź, wywołaj przez radio, zgłoś. Nie: zatrzymaj.” |

Każdy zespół ma ograniczenia. Wygrywa ten, który zna je lepiej niż jury i ma na nie odpowiedź.

---

## 10. Plan pracy do końca hackathonu

- [ ] **Teraz:** nagrywanie AIS z aisstream.io (prostokąt Bałtyku) na maszynie, która nie śpi (sekcja 11)
- [ ] Mock `public/data/` i szkielet UI (PROMPT_01)
- [ ] Pipeline: EMODnet (kable, głębokość, farmy) → bufor i strefy kotwicy
- [ ] Trasy benchmarków odtworzone z raportów (flaga `reconstructed`)
- [ ] Cechy kotwicy i Cable Risk Score; zamrożenie `scoring_config.json` przed walidacją
- [ ] Sentinel-1: sceny dla okien (daty w konfiguracji), CFAR, dopasowanie do AIS
- [ ] Copernicus Marine: stan morza dla snapshotu
- [ ] Walidacja i raport
- [ ] Tryb śledczy z powtórką Eagle S
- [ ] Ekran Limitations & Future Scaling
- [ ] Pitch i próba na czas (3 min)
- [ ] Opinia mentora z obronności lub energetyki do pitchu

---

## 11. Nagrywanie AIS: jak, żeby nie zależało od laptopa

- WebSocket nagrywa tylko wtedy, gdy proces działa. Zamknięty laptop to przerwa w danych.
- Uruchomcie rejestrator na maszynie, która nie śpi:
  - komputer stacjonarny jednego z członków zespołu;
  - darmowa lub tania maszyna w chmurze;
  - GitHub Actions jako obejście (zadanie ma limit czasu, więc zadania trzeba łączyć w serie).
- Rejestrator:
  - filtr na prostokąt Bałtyku i typy wiadomości (raporty pozycji i dane statku);
  - zapis do plików JSONL kompresowanych co godzinę;
  - automatyczne ponowne łączenie z narastającą przerwą;
  - klucz tylko w `.env.local` albo w sekretach.
- Na snapshot wystarczy kilka do kilkunastu godzin nagrania. Benchmarki nie zależą od nagrania, bo to trasy odtworzone.
- aisstream.io to darmowa usługa bez gwarancji dostępności; przerwy w połączeniu trzeba zakładać z góry.

---

## 12. Pitch: 3 minuty

1. **Problem (30 s):** Eagle S i ok. 60 mil ciągniętej kotwicy; Estlink 2 i cztery kable.
2. **Rozwiązanie (60 s):** powtórka trasy na mapie, tryb śledczy wskazujący statek nad uszkodzonym odcinkiem, karta alertu z uzasadnieniem. Nie mówimy „wynik by zadziałał przed awarią”: odtwarzanie przyczynowe (sekcja lead time w [VALIDATION_REPORT.md](VALIDATION_REPORT.md)) pokazuje, że zamrożony wynik przekracza próg dopiero po awarii (Eagle S nad C-Lion1 ok. 18 min po niej).
3. **Dowód (30 s):** benchmarki i pułapki, zamrożone progi.
4. **Biznes (30 s):** dyrektywa CER, kto płaci i za co, różnica wobec konkurencji.
5. **Uczciwość i skala (30 s):** czego satelita nie widzi, trzy warstwy, „Baltic first”.

Zdanie przewodnie: *„Duże platformy pokazują każdy statek na świecie. My odpowiadamy na jedno pytanie właściciela kabla: kto jest nad moją infrastrukturą, czy zachowuje się jak Eagle S, i z wynikiem, który da się obronić przed sądem.”*

---

## 13. Źródła

- Maritime Executive, Cutting the Cord: https://maritime-executive.com/article/cutting-the-cord
- EJIL:Talk, Christmas Day Cable Cuts in the Baltic Sea: https://www.ejiltalk.org/christmas-day-cable-cuts-in-the-baltic-sea/
- Wilson Center, oś czasu incydentów: https://www.wilsoncenter.org/microsite/9/node/128155
- Silobreaker, Threats to the seabed infrastructure: https://www.silobreaker.com/blog/geopolitical/threats-to-the-seabed-infrastructure-around-the-world/
- Copernicus, Sentinel-1D i rewizyta: https://www.copernicus.eu/pt-pt/node/101101
- ESA, Sentinel-1 Facts and figures: https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-1/Facts_and_figures
- ESA, AIS na Sentinelu-1C/1D: https://www.esa.int/ESA_Multimedia/Images/2024/11/Sentinel-1_monitors_maritime_traffic
- Forum CDSE, dostęp do danych AIS z Sentinela-1: https://forum.dataspace.copernicus.eu/t/availability-of-sentinel-1-ais-data/4798
- eoPortal, Sentinel-1 (dostawa NRT): https://www.eoportal.org/satellite-missions/copernicus-sentinel-1
- ICEYE jako Copernicus Contributing Mission: https://iceye.com/press/press-releases/iceye-named-as-a-contributing-mission-to-europes-copernicus-satellite-imaging-programme
- ICEYE, rozdzielczości trybów (UP42): https://docs.sa.up42.com/data/iceye
- ESA, IRIDE: https://www.esa.int/Applications/Observing_the_Earth/IRIDE/Introducing_IRIDE
- Komisja Europejska, dyrektywa CER: https://home-affairs.ec.europa.eu/policies/internal-security/counter-terrorism-and-radicalisation/protection/critical-infrastructure-resilience-eu-level_en
- Windward, CER dla operatorów kabli: https://windward.ai/blog/could-your-cable-operation-be-designated-under-eu-cer/
- aisstream.io: https://aisstream.io
- Duński urząd morski, polityka danych AIS: https://dma.dk/safety-at-sea/navigational-information/ais-data/ais-data-management-policy-
