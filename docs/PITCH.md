# Pitch: plan wystąpienia

CASSINI Hackathon, Warszawa, 27–29.11.2026 · wyzwanie #3: Countering transnational crime and terrorism with space data.
Format: **3 minuty pitchu + 2 minuty Q&A, po angielsku.** Kryteria: trafność (challenge, dane kosmiczne UE), innowacyjność (klient, wartość, przewaga, biznes), zespół (kompetencje, zaangażowanie po hackathonie, jakość pitchu).

Slajdy, które wspierają ten pitch: [PITCH_DECK.md](PITCH_DECK.md). Tekst na scenę jest po angielsku. Liczby pochodzą z [VALIDATION_REPORT.md](VALIDATION_REPORT.md) (config 1.1.0) i z `public/data/manifest.json`; sekcja 4 mówi, skąd każda. Przed wyjściem na scenę sprawdź, czy się nie zmieniły.

---

## 1. Jedna myśl, którą jury ma zapamiętać

> **„Big platforms show every ship on Earth. We answer one question for a cable owner: who is over my cable right now, does it behave like Eagle S, and can I prove it afterwards.”**

Wszystko w pitchu ma tę myśl wspierać. Trzy filary, w tej kolejności:

1. **Problem jest realny i ma właściciela.** Trzy przecięcia w 14 miesięcy, dwa sprawcy z włączonym AIS. Operator kabla traci miliony i musi udokumentować zagrożenie (dyrektywa CER).
2. **Działa na prawdziwych danych.** Prawdziwe nagranie AIS z dzisiejszej nocy, radar Sentinel-1, wynik zgodny z 2 z 3 incydentów, progi zamrożone przed walidacją.
3. **Jest komu to sprzedać.** Pierwszy produkt: raport śledczy po awarii (operator, ubezpieczyciel). Potem stały triage per kilometr. Potem wersja offline dla państwa.

## 2. Kto mówi, kto klika

| Rola | Osoba | Zadanie |
|---|---|---|
| Narrator | _imię_ | Cały tekst z sekcji 3, patrzy na jury, nie na ekran. |
| Demo | _imię_ | Laptop z aplikacją; klika w rytm narracji, nic nie mówi. |
| Q&A | wszyscy | Pytania techniczne: autor silnika wyniku; pytania o biznes: narrator. |

Jedna osoba mówi przez całe 3 minuty: przekazywanie mikrofonu zjada czas. Zespół przedstawia narrator na końcu, jednym zdaniem na osobę.

## 3. Scenariusz 3:00

Ok. 420 słów, czyli spokojne tempo z pauzami. Na próbie mierz stoperem; jeśli wychodzi ponad 3:00, tnij najpierw sekcję 2:05–2:30, nigdy demo.

### 0:00–0:20 · Hook (slajd 1)

> “Christmas Day 2024. The tanker Eagle S drags its anchor for almost a hundred kilometres across the Gulf of Finland and cuts the Estlink 2 power cable and four telecom cables. Its AIS transponder was on the whole time. Everyone could see it. Nobody was watching _from the cable_.”

Pauza po „the whole time”. Na slajdzie: mapa śladu Eagle S nad kablami.

### 0:20–0:45 · Problem i klient (slajd 2)

> “It's not a one-off. Three cuts in fourteen months: NewNew Polar Bear, Yi Peng 3, Eagle S. Two of the three had AIS on, so hunting dark ships alone misses most of them. The people who pay are the cable and pipeline operators: weeks of repair, millions per cut, and under the EU CER directive they must document these threats in their risk assessments by 2027. Today they have no tool that answers their question: who is over my cable, and is it behaving like Eagle S?”

### 0:45–1:45 · Demo na żywo (slajd 3, potem przeglądarka)

Narrator mówi, demo klika. Trasa kliknięć i adresy URL: [PITCH_DECK.md](PITCH_DECK.md), sekcja „Demo”.

> “This is V.E.C.T.O.R. Maritime, seen by the owner of C-Lion1, the Finland–Germany cable. This is real AIS traffic we recorded last night: over three thousand vessels.”
> [Triage: filtr „Behaviour”, klik w górną kartę (SKANE, 0.49)]
> “Every vessel over the cable gets a Cable Risk Score. Tonight nothing over C-Lion1 is high. The top one is a ferry off Rostock, medium. The card says why, in plain English: anchor reach from the seabed depth, distance from normal-traffic zones, speed behaviour. It also says what we _can't_ see, and whether Sentinel-1 radar confirmed the ship.”
> [Karta 2: Forensics, przycisk „Replay: Eagle S”]
> “Now the day after a cut. Pick the cable and the time window. Every vessel that crossed it, ranked by anchor-drag signature. Eagle S, 0.93. The orange marker is where we would have flagged it, before the reported failure. One click exports the evidence report.”

Uwaga: w snapshocie z 29.11 nad C-Lion1 nie ma alertu „high” (14 alertów, 3 z cechami zachowania). Nie obiecujemy na scenie „groźnego statku na żywo”; spokojna noc to też argument (mało fałszywych alarmów). Replay przy ×600 trwa ok. 2 min do C-Lion1, więc na scenie przewijamy oś czasu do pomarańczowego markera, zamiast czekać.

### 1:45–2:05 · Dane kosmiczne (slajd 4)

> “Space data is the independent witness. Copernicus Sentinel-1 radar checks AIS: tonight's passes confirmed 37 ships and flagged one dark-vessel candidate. Sentinel-2 locates the suspect afterwards: a 234-metre object at Yi Peng 3's reported anchorage. EMODnet gives us the seabed and cable routes, Copernicus Marine the sea state.”

### 2:05–2:30 · Dlaczego można temu ufać (slajd 5)

> “And we didn't tune it to look good. Thresholds were frozen and committed before validation; the commit hash is in the app. The score matches two of three incidents; Yi Peng 3 stays below the threshold and we report that. In twenty hours of real traffic, five percent of episodes over assets raise an alert, and we count every one as false.”

### 2:30–2:48 · Biznes (slajd 6)

> “We start with the operators who own the cables. First product: a forensic report after every cut, for them and their insurers. Next: continuous triage priced per protected kilometre. Then an offline build for navies and coast guards: same app, zero internet, data stays in the EU.”

### 2:48–3:00 · Zespół i prośba (slajd 7)

> “We're [names, one role each]. We built this in one weekend, and we're staying on it. Our ask: introduce us to one cable operator for a pilot on their as-laid route.”

## 4. Liczby na scenie i ich źródła

| Mówimy | Wartość | Źródło |
|---|---|---|
| “almost a hundred kilometres” | ślad kotwicy Eagle S | [ERR, fińska policja](https://news.err.ee/1609562608/finnish-police-eagle-s-dragged-anchor-for-almost-100-km) |
| “three cuts in fourteen months” | 10.2023 – 12.2024 | [TAIKAI_SUMMARY.md](TAIKAI_SUMMARY.md), [benchmarks/SOURCES.md](benchmarks/SOURCES.md) |
| “two of the three had AIS on” | NewNew Polar Bear, Eagle S | jw. |
| “over three thousand vessels” | 3114 (2533 klasy A + 581 klasy B), 29.11.2026, 02:00–06:59 UTC | `manifest.json` → `ais_recording` |
| “0.93” | Eagle S nad C-Lion1 | [VALIDATION_REPORT.md](VALIDATION_REPORT.md), benchmarki |
| “37 ships, one dark-vessel candidate” | 6 scen Sentinel-1 | `sar_detections.json` → `evidence_tiers`, `dark_vessel_cards` |
| “234-metre object” | 300 m od podanej pozycji kotwicowiska, 27.11.2024 | `optical_context.json` |
| “two of three incidents” | Eagle S 0.93, NewNew Polar Bear 0.91, Yi Peng 3 0.32 | [VALIDATION_REPORT.md](VALIDATION_REPORT.md) |
| “twenty hours … five percent” | 977 z 18 423 epizodów (5.3%), 20.1 h, 4046 statków | jw., „Fałszywe alarmy” |

Liczby tylko do Q&A: alerty na 100 km kabla na dobę (C-Lion1 1.45, Estlink 2 1.61, Balticconnector 10.92); 626 z 977 alertów to alerty z samego położenia, ograniczone poniżej „high”; Monte Carlo: Eagle S i NewNew Polar Bear zgodne w 100% z 200 przebiegów; lead time: 3 z 6 epizodów, 4–9 min przed awarią.

## 5. Q&A: krótkie odpowiedzi

Zasada: jedno zdanie odpowiedzi, jedno zdanie dowodu, stop. Slajd zapasowy w nawiasie.

| Pytanie | Odpowiedź |
|---|---|
| Ile fałszywych alarmów? (B1) | “5.3% of episodes over assets in 20 hours of real traffic, counted as an upper bound. For an operator that's about 1.5 alerts per 100 km of cable per day on C-Lion1, and two thirds of them are proximity-only, capped below high.” |
| Czy to ostrzeże przed awarią? (B2) | “Forensics first, early warning second. In a causal replay, 3 of 6 damaged-asset episodes alert 4 to 9 minutes before the reported failure. That's a signal, not a promise.” |
| Dlaczego Yi Peng 3 nie przekracza progu? (B3) | “Its track is reconstructed from two reported points, with no speed history. We could tune the threshold to catch it; we froze it instead, and we report the miss.” |
| Eagle S nad Estlink 2 ma tylko 0.32? (B3) | “The reconstructed track has no slow-down before that cut, so the score is honest about it. Over C-Lion1 the slow-down is in the reporting, and the score is 0.93.” |
| Czym różnicie się od Windward / Kpler / MarineTraffic? (B4) | “They look from the ship and sell data. We look from the cable, with a transparent frozen score and a forensic report. We ingest their AIS, we don't compete with it.” |
| Gdzie tu dane kosmiczne, skoro wynik liczy się z AIS? | “Sentinel-1 is the independent check on AIS: it confirms the ship is real or reveals one that isn't transmitting. EMODnet bathymetry drives anchor reach, Copernicus Marine flags storms that mimic anchor drag.” |
| Co z Galileo? | “Target architecture: response units navigate with Galileo OSNMA, so they're resistant to the GNSS spoofing we flag in others. We don't compute anything from it in the demo.” |
| Czy wykrywacie sabotaż? | “No. We tell the operator whom to check, with evidence attached. Intent is for investigators.” |
| Prawo morza, wody międzynarodowe? (B6) | “Outside territorial waters the recommended action is track, hail, report. Never stop.” |
| Skąd trasy kabli, licencje? (B7) | “EMODnet, HELCOM, OpenStreetMap; TeleGeography only in the demo, it's non-commercial. In a pilot the operator loads its as-laid route, and it never leaves their network.” |
| Klient tego chce? | Jeśli jest rozmowa z operatorem (sekcja 7): cytat. Jeśli nie: “The CER deadline forces the risk assessment; the forensic report after a cut is what insurers and investigators ask for. Validating price with operators is our next step.” |
| Model biznesowy, cena? | “Per protected kilometre for triage, per report for forensics, licence for on-premise. We won't quote a price before pilot conversations.” |
| Co dalej po hackathonie? | “Pilot with one operator on its as-laid route, dense AIS feed, scoring config v1.2 pre-registered before re-validation.” |

## 6. Czego nie mówimy

- „Wykrywamy sabotaż”, „udowadniamy zamiar”: wskazujemy, kogo sprawdzić.
- „Wykryłoby Eagle S przed awarią”: lead time to 3 z 6 epizodów na odtworzonych śladach.
- „Działa na żywo”: zawsze „recorded last night”, „snapshot”.
- „Nagraliśmy Eagle S”: ślady benchmarków są **odtworzone** z raportów, nie nagrane. Jeśli padnie pytanie, mówimy to wprost.
- „Na zdjęciu widać Yi Peng 3 / kotwicę”: widać obiekt jego rozmiaru tam, gdzie według źródeł stał.
- Skuteczność w procentach („90% accuracy”): trzy incydenty to za mało; mówimy „consistent with 2 of 3” i liczbę alarmów.
- Response Fit, role, jednostki reagujące: nie ma ich w demo i rozmywają jednego klienta.

## 7. Do zrobienia przed pitchem

- [ ] Uzupełnić imiona i role w sekcji 2 i w slajdzie 7.
- [ ] Rozmowa z jedną osobą od operatora (PSE, Gaz-System, Elering, Cinia, farma wiatrowa) albo z mentorem z branży. Jedno zdanie potwierdzenia problemu waży więcej niż nowa funkcja; wpisać cytat do Q&A i na slajd 2.
- [ ] Sprawdzić liczby z sekcji 4 po ostatnim `npm run data:manifest`.
- [ ] Trzy próby na stoperze z klikającym demo; jedna próba z awarią sieci (build offline).
- [ ] Nagrać 60-sekundowe wideo demo jako zapas (sekcja „Plan B” w [PITCH_DECK.md](PITCH_DECK.md)).
