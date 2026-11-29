# Pitch: komu sprzedajemy i co mówimy

CASSINI Hackathon, Warszawa, 27–29.11.2026 · wyzwanie #3: Countering transnational crime and terrorism with space data.
Format: 3 minuty pitchu + 2 minuty Q&A, po angielsku. Kryteria oceny: trafność (challenge i dane kosmiczne UE), innowacyjność (klient, wartość, przewaga, biznes), zespół (kompetencje, zaangażowanie po hackathonie, jakość pitchu).

Zdania do powiedzenia na scenie są po angielsku, w cudzysłowie. Liczby pochodzą z plików w `public/data/` i z [VALIDATION_REPORT.md](VALIDATION_REPORT.md); przed pitchem sprawdź, czy się nie zmieniły.

---

## 1. Komu sprzedajemy

Zaczynamy od jednej grupy: **operatorzy kabli i rurociągów na Bałtyku**. Tylko oni mają dziś przymus i budżet na ten problem; pozostali klienci przychodzą później.

### 1.1 Pierwszy klient: operatorzy infrastruktury podmorskiej

**Kto:** firmy, do których należy konkretny kabel albo rurociąg.
- energetyka: PSE (SwePol), Elering i Fingrid (Estlink), Litgrid (NordBalt);
- gaz: Gaz-System (Baltic Pipe), Gasgrid i Elering (Balticconnector);
- telekomunikacja: Cinia (C-Lion1), Arelion/Telia;
- morskie farmy wiatrowe i ich kable eksportowe: Baltic Power, PGE Baltica, Ørsted.

**Dlaczego oni:**
- **ponoszą stratę:** naprawa trwa tygodnie i kosztuje miliony, do tego kary za brak przesyłu;
- **mają termin:** według dyrektywy CER wskazany podmiot krytyczny ma 9 miesięcy na ocenę ryzyka; przy wskazaniu w lipcu 2026 daje to kwiecień 2027 (wyliczenie z [zarysu](VECTOR_MARITIME_zarys.md), sekcja 1). Zagrożenia od statków nad własną trasą muszą udokumentować tak czy inaczej;
- **produkt jest zbudowany pod nich:** patrzymy od strony kabla („kto jest nad moim kilometrem 34”), a nie od strony statku, jak Windward czy Kpler.

**Co kupują:** stały triage nad własnymi trasami, materiał do oceny ryzyka CER, raport śledczy po każdej awarii.
**Model:** abonament za chroniony kilometr albo za obiekt. Ceny nie podajemy, dopóki nie sprawdzimy jej w rozmowach z klientami.

### 1.2 Drugi klient: ubezpieczyciele i kancelarie

**Kto:** ubezpieczyciele infrastruktury, kluby P&I, kancelarie prowadzące roszczenia po incydentach.
**Co kupują:** raport po awarii: które statki przecięły uszkodzony odcinek, z wynikiem, który da się odtworzyć (zamrożone progi, sumy kontrolne danych), i z kontekstem satelitarnym (Sentinel-1, Sentinel-2).
**Model:** opłata za raport.
**Dlaczego:** tryb Forensics jest dziś najmocniejszą częścią produktu. Zamrożony wynik lepiej nadaje się do ustalenia sprawcy po awarii niż do wczesnego ostrzegania (sekcja „Wyprzedzenie alertu” w [VALIDATION_REPORT.md](VALIDATION_REPORT.md)). To najkrótsza droga do pierwszych przychodów.

### 1.3 Trzeci klient: państwo

**Kto:** Marynarka Wojenna, Straż Graniczna, Urzędy Morskie, odpowiedniki w Finlandii, Estonii i Danii, natowska misja Baltic Sentry.
**Co kupują:** wersję offline w ich sieci, dane z unijnych źródeł, eksport do systemów dowodzenia.
**Model:** pilotaż, potem licencja on-premise.
**Uwaga:** sprzedaż trwa tu długo, więc to nie jest pierwszy rynek. Build offline i dane UE są tu jednak realną przewagą, a ten kierunek najlepiej pasuje do wyzwania #3.

### 1.4 Komu nie sprzedajemy

- **Armatorom i firmom śledzącym statki:** to rynek Windward, Kpler i MarineTraffic. Nie konkurujemy z nimi danymi; przyjmujemy AIS, który klient już od nich kupuje.
- **„Każdemu, kto interesuje się Bałtykiem”:** jury chce jednej, konkretnej grupy klientów z konkretnym problemem.

### 1.5 Zdanie na pitch

> „We sell to the operators who own the cables. They lose millions per cut, and the EU CER directive makes them document vessel threats over their routes by 2027. First product: a forensic report after every cut, for them and their insurers. Next: continuous triage per protected kilometre, and an offline version for navies and coast guards.”

### 1.6 Do zrobienia przed pitchem

- [ ] Rozmowa z jedną osobą z PSE, Gaz-System albo z farmy wiatrowej (LinkedIn, mentor na hackathonie). Jedno zdanie potwierdzenia od operatora podnosi ocenę za „customer problem identification” bardziej niż nowa funkcja.

---

## 2. Scenariusz na 3 minuty

| Czas | Część | Co mówimy i pokazujemy |
|---|---|---|
| 0:00–0:20 | Hook | „Christmas Day 2024: Eagle S dragged its anchor across the Gulf of Finland and cut Estlink 2 and four telecom cables. Its AIS was on the whole time.” Dwa z trzech sprawców miały włączony AIS, więc samo szukanie „ciemnych statków” by ich nie znalazło. |
| 0:20–0:40 | Problem i klient | Właściciel kabla nie wie, kto jest nad jego infrastrukturą, a po awarii długo trwa ustalenie sprawcy. Dyrektywa CER: ocena ryzyka do 2027. Sabotaż hybrydowy, czyli wyzwanie #3. |
| 0:40–1:40 | Demo | Forensics: powtórka Eagle S, ranking statków nad uszkodzonym odcinkiem, karta z uzasadnieniem. Echa Sentinel-1 z 29.11 dopasowane do AIS. Yi Peng 3 na kotwicowisku na zdjęciu Sentinel-2. |
| 1:40–2:05 | Dane kosmiczne i dowód | Copernicus Sentinel-1 (niezależny audyt AIS), Sentinel-2 (kontekst po incydencie), Copernicus Marine (stan morza), EMODnet (dno i trasy), Galileo OSNMA jako wymóg dla jednostek reagujących (architektura docelowa). Progi zamrożone przed walidacją, hash commita w aplikacji. |
| 2:05–2:25 | Przewaga | Od strony kabla, nie statku. Wynik do obrony przed sądem i ubezpieczycielem. Offline, dane zostają w UE. Dowolne źródło AIS. |
| 2:25–2:45 | Biznes | Zdanie z punktu 1.5. Następny krok: pilot z trasą powykonawczą od jednego operatora. |
| 2:45–3:00 | Zespół | Kto co zrobił (jedno zdanie na osobę) i co zbudowaliśmy w ten weekend. **Wprost: zostajemy przy projekcie po hackathonie.** |

Zdanie przewodnie: „Big platforms show every ship on Earth. We answer one question for a cable owner: who is over my asset, does it behave like Eagle S, and with a score that holds up in court.”

---

## 3. Liczby, których używamy

| Co | Wartość | Skąd |
|---|---|---|
| Prawdziwy ruch | 2533 statki, 4191 epizodów nad obiektami, 5 h nagrania AIS (29.11.2026, 02:00–07:00 UTC) | `validation_report.json` → `snapshot` |
| Benchmarki | wynik zgodny z 2 z 3 incydentów (ślady odtworzone z raportów) | [VALIDATION_REPORT.md](VALIDATION_REPORT.md) |
| Eagle S | 0.79 nad C-Lion1 (uszkodzony obiekt) | [VALIDATION_REPORT.md](VALIDATION_REPORT.md) |
| Alarmy w ruchu normalnym | 275 epizodów ≥ 0.4 na 4191 (6.6%), górne oszacowanie | [VALIDATION_REPORT.md](VALIDATION_REPORT.md) |
| Sentinel-1 | 36 statków potwierdzonych radarem (`sar_confirmed`), 2 karty dark vessel do weryfikacji | `sar_detections.json` → `evidence_tiers`, `dark_vessel_cards` |
| Sentinel-2 | Yi Peng 3: obiekt ok. 234 m, 300 m od podanej pozycji kotwicowiska (27.11.2024) | `optical_context.json`, [benchmarks/SOURCES.md](benchmarks/SOURCES.md) |
| Eagle S, długość śladu kotwicy | „almost 100 km” według fińskiej policji | [ERR](https://news.err.ee/1609562608/finnish-police-eagle-s-dragged-anchor-for-almost-100-km) |

Sentinel-2 jednym zdaniem: „Sentinel-2 can't see the Baltic in winter: over Eagle S every scene was at least 88% cloud with the sun 7° above the horizon. That's why our evidence layer is Sentinel-1 radar, and we use Sentinel-2 where it works: to locate the suspect afterwards.”

---

## 4. Q&A: krótkie odpowiedzi

| Pytanie | Odpowiedź |
|---|---|
| Ile fałszywych alarmów? | 6.6% epizodów nad obiektami w 5 h normalnego ruchu, liczone jako górne oszacowanie. Większość to alerty tylko z położenia (bez cech zachowania), i UI to pokazuje. |
| Czy ostrzeżecie przed awarią? | „Today it's a forensics tool. Early warning needs a windowed speed feature: that's config v1.1, pre-registered and re-validated.” |
| Dlaczego Yi Peng 3 jest poniżej progu? | Ślad odtworzony z dwóch punktów z raportów prasowych, bez bazy prędkości. Nie dopasowujemy śladu do progu. |
| Co z Galileo? | Nie liczymy nic z Galileo. OSNMA to wymóg dla jednostek reagujących, odpornych na fałszowanie pozycji, które wykrywamy u innych. |
| Czym różnicie się od Windward? | Oni patrzą od strony statku i sprzedają dane. My od strony kabla, z jawnym, zamrożonym wynikiem i raportem śledczym; przyjmujemy ich AIS. |
| Licencje danych? | TeleGeography i EOX tylko w demo (licencje niekomercyjne). W pilocie klient wgrywa własną trasę powykonawczą, a podkład robimy z Sentinel-2. |
| Prawo morza? | Poza wodami terytorialnymi wynik oznacza: śledź, wywołaj przez radio, zgłoś. Nie: zatrzymaj. |
| Skąd trasy kabli? | EMODnet, HELCOM, OSM, TeleGeography (schematycznie). W pilocie trasa powykonawcza od klienta, która zostaje u niego. |

---

## 5. Czego nie mówimy

- „Wykrywamy sabotaż” albo „udowadniamy zamiar”: wskazujemy, kogo sprawdzić.
- „Wynik by zadziałał przed awarią”: odtwarzanie przyczynowe pokazuje alert przed awarią tylko w 1 z 5 przypadków.
- „Na zdjęciu widać kotwicę” albo „zdjęcie identyfikuje Yi Peng 3”: widać obiekt o jego rozmiarze tam, gdzie według źródeł stał.
- „Działa na żywo”: zawsze „snapshot z datą”.
- Skuteczność w procentach: trzy incydenty to za mało; podajemy zgodność i liczbę alarmów.
