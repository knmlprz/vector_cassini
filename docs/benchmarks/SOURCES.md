# Benchmarki: dossier źródeł i trasy odtworzone

Trzy incydenty walidacyjne (zarys, sekcja 6) nie mają surowego AIS. Trasy odtworzono z publicznych raportów i oznaczono jako odtworzone (`reconstructed: true`, `density: "reconstructed"`). Ten plik zbiera, co źródła mówią wprost, co z tego wyprowadziliśmy i czego nadal brakuje.

- Waypointy: [config/benchmarks/](../../config/benchmarks/) (`<id>.waypoints.json`, każdy punkt z URL-em źródła, promieniem niepewności i opisem wyprowadzenia).
- Ślady co 60 s: `public/data/tracks/benchmarks.json` ([scripts/benchmarks/build_tracks.py](../../scripts/benchmarks/build_tracks.py)).
- Kontrole: [docs/benchmarks/sanity.json](sanity.json) i rysunki `docs/img/benchmark_<id>.png` ([scripts/benchmarks/check_tracks.py](../../scripts/benchmarks/check_tracks.py)).
- Czasy awarii: `events` w [config/windows.json](../../config/windows.json).

Strefy czasowe: Finlandia, Estonia i Litwa mają zimą EET (UTC+2), latem EEST (UTC+3). Październik 2023 = EEST, listopad i grudzień 2024 = EET.

## Zasady wyprowadzania pozycji

Żadne z przeczytanych źródeł nie podaje współrzędnych miejsc awarii ani pozycji statków w chwili awarii (wyjątek: kotwicowisko Yi Peng 3 w Kattegacie). Źródła podają za to opisy: „przeciął Estlink 2 o 10:26 GMT”, „52 km od Hiiumaa”, „blisko skrzyżowania Balticconnectora z Nord Stream 1”. Pozycję wyprowadzamy tylko z takiego opisu, łącząc go z geometrią linii z `public/data/cables.geojson` i ze współrzędnymi punktów odniesienia z Wikipedii (cypel Porkkala, latarnia Tahkuna, latarnia Långe Jan, Paldiski). Promień niepewności pokrywa:

- dowolność opisu (kierunek „off Porkkalanniemi”, odległość „south of Öland”),
- poglądowość trasy kabla (linie TeleGeography mają po kilka wierzchołków, `route_quality: schematic`),
- przy kablach z kilku możliwych miejsc: rozpiętość dopuszczalnego odcinka.

Między waypointami ślad biegnie po ortodromie. To uproszczenie: Eagle S zawracał, Yi Peng 3 krążył, a tego rekonstrukcja nie odtwarza. Kurs dziobu (`heading`) jest pusty, więc cechy 2 i 4 (rozjazd kursu, wahania prędkości) mają zwracać `missing`.

---

## 1. Eagle S: Estlink 2 i kable telekomunikacyjne (25.12.2024)

### Statek

| Pole | Wartość | Źródło |
|---|---|---|
| Nazwa, bandera | Eagle S, Wyspy Cooka; tankowiec | [ERR](https://news.err.ee/1609562608/finnish-police-eagle-s-dragged-anchor-for-almost-100-km), [Euronews](https://www.euronews.com/2024/12/29/police-in-finland-move-ship-suspected-of-undersea-cable-damage-closer-to-port) |
| IMO / MMSI | 9329760 / 518998865 | [Maritime Optima](https://maritimeoptima.com/public/vessels/pages/imo:9329760/mmsi:518998865/EAGLE_S.html) (serwis komercyjny, nie urząd) |
| Typ, długość | tankowiec LR1, ok. 229 m (228.6 m w innych bazach) | [VesselFinder](https://www.vesselfinder.com/vessels/details/9329760), [MarEx](https://www.maritime-executive.com/article/suspected-sabotage-ship-dragged-anchor-for-up-to-50-nautical-miles) |
| Rejs | z Ust-Ługi z benzyną; cel Aliağa albo Port Said (źródła się różnią) | [Wikipedia](https://en.wikipedia.org/wiki/2024_Estlink_2_incident), [Yle](https://yle.fi/a/74-20133606) |

### Czasy awarii

| Obiekt | Czas (UTC) | Źródło | Uwagi |
|---|---|---|---|
| Estlink 2 | **10:26** | Elering przez [ERR](https://news.err.ee/1609560631/yle-russian-shadow-fleet-tanker-in-the-area-when-estlink-2-goes-offline): wyłączenie o 12:26 EET; Fingrid przez [Yle](https://yle.fi/a/74-20133606) | Strony Fingrid podają tylko „after noon”. Awaria w części podmorskiej, po stronie fińskiej, miejsce niepotwierdzone fizycznie ([ERR](https://news.err.ee/1609560733/estlink-2-suspected-fault-location-on-the-bottom-of-the-gulf-of-finland)). |
| C-Lion1 | **16:44** | [Cinia](https://www.cinia.fi/en/news/fault-detected-in-cinia-c-lion1-submarine-cable): „6:44 p.m.” | Strefy czasowej na stronie nie ma; przyjęto EET. Miejsce: Zatoka Fińska, na południowy wschód od Porkkalanniemi, ok. 60 km od Helsinek. |
| 2 kable Elisa (FI–EE) i inne kable danych | **TODO_VERIFY** | [Yle](https://yle.fi/a/74-20133606), [Helsinki Times](https://www.helsinkitimes.fi/finland/finland-news/domestic/25908-tanker-from-russia-s-shadow-fleet-suspected-over-finland-estonia-link-failure.html) | Tylko „wieczorem” i „kilka godzin po” Estlink 2. |

### Trasa i zachowanie (co mówią źródła)

- Statek przeciął Estlink 2 o 10:26 GMT ([Wikipedia](https://en.wikipedia.org/wiki/2024_Estlink_2_incident)); przy kablu wyraźnie zwolnił ([ERR](https://news.err.ee/1609560631/yle-russian-shadow-fleet-tanker-in-the-area-when-estlink-2-goes-offline), za MarineTraffic). Prędkości w węzłach żadne źródło nie podaje; „ćwierć zwykłej prędkości” to wpis obserwatora w mediach społecznościowych, niezweryfikowany.
- Zawrócił w stronę Rosji ok. 13:50 czasu fińskiego, wrócił na kurs ok. 14:20 ([Yle](https://yle.fi/a/74-20133606)). Miejsca nie podano.
- Nad kablami danych przepłynął między 18:00 a 19:00 czasu fińskiego ([Yle](https://yle.fi/a/74-20133606), za MarineTraffic).
- Ślad wleczonej kotwicy: „dziesiątki kilometrów, jeśli nie prawie sto” (policja, [ERR](https://news.err.ee/1609562608/finnish-police-eagle-s-dragged-anchor-for-almost-100-km)); do 50 mil morskich wg sonaru ([MarEx](https://www.maritime-executive.com/article/suspected-sabotage-ship-dragged-anchor-for-up-to-50-nautical-miles)).
- Kotwicę znaleziono przy zachodnim końcu śladu, koło półwyspu Porkkala, na głębokości ok. 80 m; wydobyta 6 albo 7 stycznia 2025 (źródła się różnią: [gCaptain](https://gcaptain.com/anchor-suspected-of-causing-estlink2-cable-damage-recovered-from-baltic-sea), [Wikipedia](https://en.wikipedia.org/wiki/2024_Estlink_2_incident)).
- Pierwszy kontakt Straży Granicznej ok. 18:30 ([Yle](https://yle.fi/a/74-20133606)); wejście na pokład 26.12 o 00:28 czasu fińskiego, na wodach terytorialnych ([Wikipedia](https://en.wikipedia.org/wiki/2024_Estlink_2_incident); [ERR](https://news.err.ee/1609560763/finnish-police-ship-at-the-site-of-estlink-2-s-breakage-missing-anchor) cytuje „12:28 a.m.”). Statek trzymano ok. 15 km od brzegu przy Porkkalanniemi ([Yle](https://yle.fi/a/74-20133606)); 28.12 przeprowadzono go na kotwicowisko Svartbäck koło Porvoo.

### Waypointy

| # | Czas UTC | Pozycja | Promień | Jak wyprowadzono |
|---|---|---|---|---|
| 1 | 10:26 | 60.024 N, 25.681 E | 25 km | Na linii Estlink 2 (`osm-hvdc-estlink-2`), po stronie fińskiej części podmorskiej i nie dalej niż ok. 93 km (50 Mm) od końca śladu kotwicy przy Porkkali. Dopuszczalny odcinek: ok. 20–68 km od fińskiego brzegu; punkt w środku. |
| 2 | 16:30 (±30 min) | 59.7248 N, 24.3544 E | 15 km | Miejsce awarii C-Lion1 wg Cinii. „60 km od Helsinek” odczytano jako 60 km wzdłuż kabla (`tg-c-lion1-0`), bo operatorzy lokalizują awarie po długości włókna; wynik leży ok. 29 km na S od cypla Porkkala, a nie na SE. Odczyt w linii prostej dałby punkt ok. 54 km na SE od Porkkali, daleko od miejsca znalezienia kotwicy. Czas: środek okna Yle. |
| 3 | 22:28 | 59.8484 N, 24.433 E | 8 km | „ok. 15 km od brzegu przy Porkkalanniemi” (Yle); kierunek nieznany, przyjęto 15 km na S od cypla (59.983 N, 24.433 E, [Wikipedia](https://en.wikipedia.org/wiki/Porkkala)). Czas: wejście na pokład. |
| 4 | 26.12 14:31 | 59.8484 N, 24.433 E | 8 km | Podpis zdjęcia w [Yle](https://yle.fi/a/74-20133606) (Vesselfinder): Eagle S i Turva 515 m od siebie o 16:31 w czwartek (26.12, przyjęto EET). Pozycja jak w punkcie 3 (statek trzymany ok. 15 km od Porkkalanniemi). |

Punkty dodane w v1.1 (29.11.2026, przed przeliczeniem wyniku): zawrót wg [Yle](https://yle.fi/a/74-20133606) (MarineTraffic): „turned back towards Russia at around 1:50 pm Finnish time and proceeded about half a kilometre backwards”, powrót na kurs ok. 14:20, czyli 11:50 i 12:20 UTC. Miejsca zawrotu żadne źródło nie podaje, więc oba punkty leżą na ortodromie punkt 1 → punkt C-Lion1 w ułamku czasu ruchu (84 z 334 min, bez 30 min zawrotu): 59.9500 N, 25.3451 E, promień 25 km. Cofnięcie o 0.5 km jest poniżej rozdzielczości śladu. Numeracja w pliku waypointów: 1 Estlink 2, 2–3 zawrót, 4 C-Lion1, 5 wejście na pokład, 6 trzymanie 26.12 14:31 (w tabeli wyżej: 1, 2, 3, 4).

---

## 2. Yi Peng 3: BCS East-West Interlink i C-Lion1 (17–18.11.2024)

### Statek

| Pole | Wartość | Źródło |
|---|---|---|
| IMO / MMSI / sygnał | 9224984 / 414270000 / BLBK9 | [Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions) |
| Typ, długość | masowiec, 75 121 DWT, 225 m (Babel podaje 217 m) | [Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions), [Lloyd's List](https://www.lloydslist.com/LL1151512/Chinese-bulker-suspected-of-cutting-Baltic-cables) |
| Bandera, armator | Chiny (Ningbo), Ningbo Yipeng Shipping | [Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions) |
| Rejs | z Ust-Ługi 15.11 z nawozem; cel najczęściej Port Said | [Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions), [TWZ](https://www.twz.com/news-features/danish-navy-shadows-chinese-cargo-ship-after-baltic-sea-cable-damage) (Babel podaje 11.11) |

### Czasy awarii

| Obiekt | Czas (UTC) | Źródło | Uwagi |
|---|---|---|---|
| BCS East-West Interlink | **08:00, 17.11** | [Cloudflare](https://blog.cloudflare.com/resilient-internet-connectivity-baltic-cable-cuts/), ESCA przez [SubmarineNetworks](https://www.submarinenetworks.com/en/systems/intra-europe/sea-lion/c-lion1-breaks-in-the-baltic-sea,-no-evidence-of-intentional-damage), Telia przez [LRT](https://www.lrt.lt/en/news-in-english/19/2416006/undersea-cable-between-lithuania-and-sweden-damaged-telia) | Telia: ok. 10:00 czasu lokalnego. Głębokość 100–150 m. Współrzędnych brak. |
| C-Lion1 | **02:04, 18.11** | [Cinia](https://www.cinia.fi/en/news/a-fault-in-the-cinia-c-lion1-submarine-cable-between-finland-and-germany): wykryto o 4:04 EET | „Szwedzka strefa ekonomiczna, na wschód od południowego cypla Olandii, ok. 700 km od Helsinek”. Głębokość 20–40 m. |

Obie awarie dzieli 97–105 km ([Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)); oba kable się krzyżują ([LRT](https://www.lrt.lt/en/news-in-english/19/2416006/undersea-cable-between-lithuania-and-sweden-damaged-telia), CTO Telii).

### Trasa i zachowanie

- 17.11 między 01:30 a 11:19 UTC statek mijał Gotlandię i przeciął BCS; nad miejscami obu awarii przepływał kilkakrotnie ([Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)).
- Trasa „bardzo dokładnie pokrywa się z kablem C-Lion”, typowa dla masowców z Ust-Ługi ([Lloyd's List](https://www.lloydslist.com/LL1151512/Chinese-bulker-suspected-of-cutting-Baltic-cables)); C-Lion1 biegnie wzdłuż trasy Nord Stream ([LRT](https://www.lrt.lt/en/news-in-english/19/2416311/sweden-probing-undersea-cable-incident-lithuania-clarifying-details)).
- Za Gotlandią AIS wyłączony na 7.5 h, włączony ponownie o 22:41 UTC na południe od Olandii ([Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)). Początek przerwy (ok. 15:11 UTC) wyliczony: 22:41 minus 7.5 h.
- Prędkość ok. 7 węzłów wg AIS (Telegraph przez [Wikipedię](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)); chwila pomiaru nieznana.
- Na południe od Olandii statek stanął, dryfował i zatoczył dwa koła przez prawie 90 minut (Kieler Nachrichten przez [TWZ](https://www.twz.com/news-features/danish-navy-shadows-chinese-cargo-ship-after-baltic-sea-cable-damage)); inny obserwator pisze o 70 minutach. Godziny brak.
- Podejrzenie śledczych (WSJ): kotwica wleczona ponad 160 km. To podejrzenie, nie pomiar.
- 19.11 ok. południa w Wielkim Bełcie, kierunek N ([Babel](https://babel.ua/en/news/112838-a-chinese-ship-passed-there-before-the-underwater-cables-in-the-baltic-sea-broke), podpis zdjęcia); od 20.11 na pozycji 56.41165 N, 11.653553 E w Kattegacie, w duńskiej strefie ekonomicznej ([Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)); 21.12 odpłynął.

### Waypointy

| # | Czas UTC | Pozycja | Promień | Jak wyprowadzono |
|---|---|---|---|---|
| 1 | 17.11 08:00 | 57.2242 N, 19.2669 E | 25 km | Skrzyżowanie BCS (`tg-bcs-east-west-interlink-0`) z Nord Stream 1 (EMODnet): trasa statku = trasa C-Lion1 = trasa Nord Stream (Lloyd's List, LRT). Czas = awaria BCS. |
| 2 | 17.11 22:41 | 56.0615 N, 16.3985 E | 15 km | „Na południe od Olandii”: 15 km na S od Långe Jan (56.1962 N, 16.3985 E, [Wikipedia](https://en.wikipedia.org/wiki/L%C3%A5nge_Jan)); odległość nieznana. |

Miejsce awarii C-Lion1 (do kontroli, nie waypoint): Nord Stream 1 na szerokości Långe Jan, 56.196 N, 17.958 E, ok. 97 km na E od cypla, promień 20 km.

Kattegat i Wielki Bełt nie weszły do śladu: odcinek ortodromy z Olandii do Bełtu przeciąłby Skanię, a punktów pośrednich ze źródłem nie ma.

**Kontekst po incydencie: Sentinel-2.** Statek stał na kotwicy w Kattegacie od ok. 20.11 (kotwicowisko 56.41165 N, 11.653553 E, [Wikipedia](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions)) do ok. 21.12.2024 ([Bloomberg](https://www.bloomberg.com/news/articles/2024-12-21/chinese-vessel-linked-to-broken-baltic-sea-data-cables-sails-off), [Lloyd's List](https://www.lloydslist.com/LL1151916/Yi-Peng-3-sails-from-Danish-strait-amid-Swedish-claims-China-stifled-investigation)). `scripts/sentinel2/find_yi_peng_3.py` przejrzał 13 scen Sentinel-2 L2A z tego okresu:
- 27.11.2024 10:43 UTC (bezchmurnie przy kotwicowisku): wydłużony obiekt ok. 234 × 54 m (zasięg pikseli 10 m, zgrubnie), 300 m od podanej pozycji; długość zgodna z 225 m statku;
- 17.12.2024 10:43 UTC (mgiełka): obiekt w tym samym miejscu (418 m od pozycji), długości nie mierzymy;
- 9.12 chmury nad kotwicowiskiem; 4.12 katalog podaje 0% chmur, ale kafel nie ma danych w tym miejscu (krawędź pasa); pozostałe sceny ≥ 85% chmur.

Zdjęcie optyczne nie identyfikuje statku i nie mówi nic o ciągnięciu kotwicy: pokazuje obiekt o rozmiarze Yi Peng 3 tam, gdzie według źródeł stał. Nie wchodzi do śladu ani do wyniku. Liczby: `public/data/optical_context.json` (pokazuje je tryb Forensics po wybraniu Yi Peng 3), wycinki: `public/data/optical_chips/yi_peng_3/`, rysunek do pitchu: `docs/img/s2_yi_peng_3_kattegat.png`.

---

## 3. NewNew Polar Bear: Balticconnector i kable (07–08.10.2023)

### Statek

| Pole | Wartość | Źródło |
|---|---|---|
| Bandera, typ | Hongkong; kontenerowiec | [OGJ](https://www.ogj.com/pipelines-transportation/pipelines/article/14300751/finland-says-chinese-container-ship-likely-cause-of-balticconnector-pipeline-damage), [ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light) |
| IMO / MMSI | 9313204 / 477893800 | [Wikipedia](https://en.wikipedia.org/wiki/Newnew_Polar_Bear), [Maritime Optima](https://maritimeoptima.com/public/vessels/pages/imo:9313204/mmsi:477893800/NEWNEW_POLAR_BEAR.html) |
| Długość | 169 m | [Wikipedia](https://en.wikipedia.org/wiki/Newnew_Polar_Bear) |
| Rejs | Kaliningrad → Petersburg, potem Archangielsk | [ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light), [MarEx](https://maritime-executive.com/article/chinese-boxship-is-the-main-suspect-in-baltic-pipeline-breach) |

### Czasy awarii

| Obiekt | Czas (UTC) | Źródło | Uwagi |
|---|---|---|---|
| Balticconnector | **22:20, 07.10** | NORSAR przez [LNG Prime](https://lngprime.com/europe/finland-says-balticconnector-pipeline-damage-likely-caused-by-external-activity/94372/): zdarzenie o 01:20 czasu fińskiego | To czas sejsmiczny, nie czas spadku ciśnienia od operatora (ten: **TODO_VERIFY**). Statek nad rurociągiem ok. 01:12–01:20 ([MarEx](https://maritime-executive.com/article/chinese-boxship-is-the-main-suspect-in-baltic-pipeline-breach)). Uszkodzenie w fińskiej strefie ekonomicznej ([rząd Finlandii](https://valtioneuvosto.fi/en/-/10616/location-of-leak-in-balticconnector-gas-pipeline-identified-in-finland-s-economic-zone)), głębokość ok. 60 m ([Yle](https://yle.fi/a/74-20084948)). |
| EE-S1 (Szwecja–Estonia, Arelion) | **ok. 15:20, 07.10** (wyliczone) | [ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light) | Statek wszedł w estońską strefę tuż przed 17:20 i godzinę później przepłynął nad kablem; przyjęto EEST. Uszkodzenie 52 km od Hiiumaa, kabel zdeformowany, nie przerwany. Znacznik operatora: **TODO_VERIFY**. |
| Kabel Elisa (FI–EE) | **TODO_VERIFY** | [ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light) | „Około trzeciej” (data i strefa domyślne); kabla nie wskazano. Uszkodzenie w estońskiej strefie ([OSW](https://www.osw.waw.pl/en/publikacje/analyses/2023-10-11/balticconnector-gas-pipeline-damage), przypuszczenie). |

### Trasa i zachowanie

- Do rurociągu siedem godzin po pierwszym kablu ([ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light)); to zgadza się z 18:20 + 7 h = 01:20 EEST.
- Kotwica uderzyła w rurociąg przy 11 węzłach, potem prędkość spadła do 6 ([ERR](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light)). **Sprzeczność:** Postimees pisze, że prędkość się nie zmieniła ([Postimees](https://news.postimees.ee/7883148/anchor-suspected-as-cause-of-pipeline-damage-between-estonia-and-finland)). W śladzie zapisano 11 węzłów tylko w punkcie uderzenia.
- Bruzda po kotwicy: 180 km wg ERR; „dziesiątki kilometrów” wg Yle; szerokość 1.5–4 m (NBI przez OGJ). Kotwica (6 t, bez jednej łapy) leżała kilka metrów od uszkodzenia, wydobyta 24.10.2023.
- NORSAR lokalizuje zdarzenie ok. 40 km na N od Paldiski, blisko skrzyżowania z Nord Stream 1; wg ERR (cytowanego na forum Metabunk, źródło społecznościowe) uszkodzenie leży bliżej nitki 1A.

### Waypointy

| # | Czas UTC | Pozycja | Promień | Jak wyprowadzono |
|---|---|---|---|---|
| 1 | 07.10 15:20 | 59.142 N, 21.684 E | 12 km | Na linii EE-S1 (`tg-sweden-estonia-ee-s-1-0`) 52 km od latarni Tahkuna (północny cypel Hiiumaa). Są dwa takie punkty (21.68 E i 23.40 E); wybrano zachodni, bo pasuje do „godzinę po wejściu w estońską strefę” i do ok. 11 węzłów do Balticconnectora (wschodni wymagałby ok. 4 węzłów). |
| 2 | 07.10 22:20 | 59.6749 N, 24.0786 E | 3 km | Skrzyżowanie Balticconnectora z Nord Stream 1 w danych EMODnet (ok. 36 km na N od Paldiski), SOG 11 kn ze źródła. |

Zmiana w v1.1 (29.11.2026, przed przeliczeniem wyniku): Reuters na podstawie danych MarineTraffic ([MarineLink, 7.11.2023](https://www.marinelink.com/news/russian-firm-says-baltic-telecoms-cable-509285)) podaje cztery przejścia: kabel szwedzko-estoński o 15:13 GMT, kabel rosyjski ok. 20:20 GMT, Balticconnector o 22:20 GMT, linia telekomunikacyjna Finlandia–Estonia o 23:49 GMT. Rostelecom: uszkodzenie kabla zarejestrowano o 20:30 GMT, 28 km od miejsca rozerwania Balticconnectora, a statek był „w punkcie o współrzędnych pokrywających się z trasą linii”. Ślad ma teraz 4 punkty:

| # | Czas UTC | Pozycja | Promień | Jak wyprowadzono |
|---|---|---|---|---|
| 1 | 07.10 15:13 | 59.142 N, 21.684 E | 12 km | Czas z Reutersa (zastępuje wyliczone 15:20; różnica 7 min). Pozycja bez zmian (52 km od Tahkuny na EE-S1). |
| 2 | 07.10 20:20 | 59.5008 N, 23.7198 E | 10 km | Na linii Baltika (`tg-kingisepp-kaliningrad-system-baltika-0`) 28 km od punktu 3. Są dwa takie punkty (23.72 E i 24.58 E); wschodni wymagałby minięcia Balticconnectora i powrotu, zachodni daje ok. 13 kn od punktu 1 i ok. 8 kn do punktu 3. |
| 3 | 07.10 22:20 | 59.6749 N, 24.0786 E | 3 km | Bez zmian; Reuters podaje ten sam czas. |
| 4 | 07.10 23:49 | 59.677 N, 24.525 E | 15 km | Linii Reuters nie nazywa. Przy kursie na wschód (cel: Petersburg) wzdłuż równoleżnika punktu 3 linie FI–EE z `cables.geojson` wymagają: EESF-3 6.8 kn, E-FINEST 11.5 kn, Baltic Sea Submarine Cable 13.8 kn, dalsze 16–21 kn. ERR podaje 11 kn spadające do 6, więc pasują EESF-3 i E-FINEST; punkt w połowie, promień obejmuje obie linie i nieznany kurs. |

Nowy uszkodzony obiekt w `damaged`: Baltika (Rostelecom, „przecięty całkowicie”), awaria 20:30 GMT. Czas awarii EE-S1 = czas przejścia z MarineTraffic (15:13), bo znacznika operatora nadal brak.

---

## Yi Peng 3: brak nowych punktów (v1.1)

Przejrzane 29.11.2026: Wikipedia (kable 2024), [LRT 28.11.2024](https://www.lrt.lt/en/news-in-english/19/2426033/chinese-ship-suspected-of-deliberately-cutting-cables-in-baltic-sea-media), [MarEx za WSJ](https://maritime-executive.com/article/wsj-chinese-ship-dragged-anchor-for-100-miles-and-cut-two-cables). Żadne nie łączy czasu z miejscem: „między 01:30 a 11:19 UTC minął Gotlandię” (bez pozycji), „rzucił kotwicę ok. 21:00 czasu lokalnego 17.11 na wodach szwedzkich” (LRT; sprzeczne z awarią BCS o 08:00 UTC tego dnia, bez pozycji), „drugi kabel następnego dnia ok. 3:00 po ok. 178 km” (bez strefy czasowej i punktu startu). Ślad zostaje z 2 punktami.

## Prawdziwy historyczny AIS (v1.1)

Szukaliśmy surowego AIS z chwil incydentów. Archiwum Duńskiego Urzędu Morskiego (DMA, dzienne CSV, bezpłatne) obejmuje wody duńskie, a nie Zatokę Fińską ani okolice Gotlandii i Olandii; z naszej sieci serwer archiwum nie odpowiadał. Serwer AIS HELCOM nie jest publiczny, Digitraffic (Finlandia) nie udostępnia historii z 2023–2024, aisstream.io nie ma historii. Wynik: brak, benchmarki pozostają `reconstructed: true`.

## Wyniki kontroli (scripts/benchmarks/check_tracks.py)

Bufor obiektu: 2 km. Waypoint postawiony na linii obiektu daje zgodność z konstrukcji, więc kontrola przecięcia sprawdza wtedy spójność rekonstrukcji, a nie niezależny dowód.

| Benchmark | Obiekt | Wynik | Przesunięcie względem awarii | Uwagi |
|---|---|---|---|---|
| Eagle S | Estlink 2 | ślad zaczyna się na linii | 0 min (z konstrukcji) | brak punktu przed 10:26, więc nie ma „wejścia” w bufor |
| Eagle S | C-Lion1 | przecięcie 16:13 | −31 min | do miejsca awarii wg Cinii w chwili awarii 0.6 km |
| Yi Peng 3 | BCS | ślad zaczyna się na linii | 0 min (z konstrukcji) | |
| Yi Peng 3 | C-Lion1 | **brak przecięcia**, 33 km od linii `tg-c-lion1-0` | najbliżej 18 h przed awarią | do miejsca awarii wg Cinii najbliżej 46 km o 16:53 UTC (9 h przed awarią); awaria o 02:04 jest już poza śladem |
| NewNew Polar Bear | Balticconnector | wejście w bufor 22:15 | −5 min (z konstrukcji) | |
| NewNew Polar Bear | EE-S1 | przecięcie 15:20 | 0 min (z konstrukcji) | |

Prędkości z odcinków: Eagle S 7.2 i 1.3 kn, Yi Peng 3 8.0 kn, NewNew Polar Bear 11.4 kn. Żadna nie przekracza 20 kn. Zgodne z AIS tam, gdzie go cytowano (Yi Peng 3 ok. 7 kn, NewNew Polar Bear 11 kn).

## Najsłabsze założenia

- **Eagle S:** miejsce przecięcia Estlink 2 (promień 25 km; tylko „strona fińska” i długość śladu kotwicy); interpretacja „60 km od Helsinek” jako odległości wzdłuż kabla; brak zawrotu z 11:50–12:20 UTC w śladzie (odcinek 1 to średnio 7.2 kn, w rzeczywistości statek zwalniał i zawracał).
- **Yi Peng 3:** obie pozycje wyprowadzone (żadnych współrzędnych awarii); założenie, że trasa = trasa Nord Stream; nasze miejsca awarii dzieli ok. 140 km, a źródła mówią o 97–105 km; linia C-Lion1 z TeleGeography leży przy Olandii ok. 100 km na wschód od Nord Stream, więc kontrola przecięcia z `cables.geojson` nie może się udać; krążenie przy Olandii i przejście nad C-Lion1 w czasie przerwy AIS nie są odtworzone.
- **NewNew Polar Bear:** czas EE-S1 wyliczony z „godzinę po wejściu” i przyjętej strefy EEST; wybór zachodniego z dwóch punktów 52 km od Hiiumaa; Tahkuna jako „brzeg Hiiumaa”; sprzeczność co do spadku prędkości.

## Nadal TODO_VERIFY

- Eagle S: godziny awarii kabli Elisa i pozostałych kabli danych; współrzędne awarii Estlink 2; miejsce zawrotu; godzina wyjścia z Ust-Ługi.
- Yi Peng 3: współrzędne obu awarii; godzina postoju przy Olandii; godzina przejścia nad C-Lion1.
- NewNew Polar Bear: znaczniki operatorów (Gasgrid/Elering dla spadku ciśnienia, Arelion dla EE-S1); identyfikacja i godzina awarii kabla Elisa.
- Raport fińskiej komisji badania wypadków (Turvallisuustutkintakeskus) o Balticconnectorze: nie znaleźliśmy go wśród źródeł; śledztwa prowadziła policja (NBI/KRP).

## Lista źródeł

Urzędy i operatorzy: [Cinia, C-Lion1 11.2024](https://www.cinia.fi/en/news/a-fault-in-the-cinia-c-lion1-submarine-cable-between-finland-and-germany), [Cinia, C-Lion1 12.2024](https://www.cinia.fi/en/news/fault-detected-in-cinia-c-lion1-submarine-cable), [Cinia, naprawa](https://www.cinia.fi/en/news/cinias-c-lion1-submarine-cable-has-fully-restored), [Fingrid 25.12.2024](https://www.fingrid.fi/en/news/news/2024/estlink-2-electricity-transmission-link-between-finland-and-estonia-has-failed-investigation-continues2/), [Fingrid 26.12.2024](https://www.fingrid.fi/en/news/news/2024/fault-in-the-estlink-2-electricity-transmission-connection-between-finland-and-estonia-located-in-the-submarine-cable/), [rząd Finlandii, Balticconnector](https://valtioneuvosto.fi/en/-/10616/location-of-leak-in-balticconnector-gas-pipeline-identified-in-finland-s-economic-zone).

Media i analizy: [Yle, trasa Eagle S](https://yle.fi/a/74-20133606), [Yle, Balticconnector](https://yle.fi/a/74-20084948), ERR ([1](https://news.err.ee/1609562608/finnish-police-eagle-s-dragged-anchor-for-almost-100-km), [2](https://news.err.ee/1609560631/yle-russian-shadow-fleet-tanker-in-the-area-when-estlink-2-goes-offline), [3](https://news.err.ee/1609560733/estlink-2-suspected-fault-location-on-the-bottom-of-the-gulf-of-finland), [4](https://news.err.ee/1609560763/finnish-police-ship-at-the-site-of-estlink-2-s-breakage-missing-anchor), [5](https://news.err.ee/1609470556/new-balticconnector-pipeline-damage-facts-come-to-light)), [Maritime Executive, 50 Mm](https://www.maritime-executive.com/article/suspected-sabotage-ship-dragged-anchor-for-up-to-50-nautical-miles), [Maritime Executive, Balticconnector](https://maritime-executive.com/article/chinese-boxship-is-the-main-suspect-in-baltic-pipeline-breach), [gCaptain](https://gcaptain.com/anchor-suspected-of-causing-estlink2-cable-damage-recovered-from-baltic-sea), [Euronews](https://www.euronews.com/2024/12/29/police-in-finland-move-ship-suspected-of-undersea-cable-damage-closer-to-port), [Helsinki Times](https://www.helsinkitimes.fi/finland/finland-news/domestic/25908-tanker-from-russia-s-shadow-fleet-suspected-over-finland-estonia-link-failure.html), [Cloudflare](https://blog.cloudflare.com/resilient-internet-connectivity-baltic-cable-cuts/), [SubmarineNetworks](https://www.submarinenetworks.com/en/systems/intra-europe/sea-lion/c-lion1-breaks-in-the-baltic-sea,-no-evidence-of-intentional-damage), LRT ([1](https://www.lrt.lt/en/news-in-english/19/2416006/undersea-cable-between-lithuania-and-sweden-damaged-telia), [2](https://www.lrt.lt/en/news-in-english/19/2416311/sweden-probing-undersea-cable-incident-lithuania-clarifying-details)), [Lloyd's List](https://www.lloydslist.com/LL1151512/Chinese-bulker-suspected-of-cutting-Baltic-cables), [TWZ](https://www.twz.com/news-features/danish-navy-shadows-chinese-cargo-ship-after-baltic-sea-cable-damage), [Foreign Policy](https://foreignpolicy.com/2024/11/20/will-denmark-expose-chinese-russian-sabotage-in-the-baltic/), [Babel](https://babel.ua/en/news/112838-a-chinese-ship-passed-there-before-the-underwater-cables-in-the-baltic-sea-broke), [LNG Prime](https://lngprime.com/europe/finland-says-balticconnector-pipeline-damage-likely-caused-by-external-activity/94372/), [OGJ](https://www.ogj.com/pipelines-transportation/pipelines/article/14300751/finland-says-chinese-container-ship-likely-cause-of-balticconnector-pipeline-damage), [Postimees](https://news.postimees.ee/7883148/anchor-suspected-as-cause-of-pipeline-damage-between-estonia-and-finland), [OSW](https://www.osw.waw.pl/en/publikacje/analyses/2023-10-11/balticconnector-gas-pipeline-damage), [Metabunk](https://www.metabunk.org/threads/balticconnector-pipeline-damage.13210/) (forum, tylko jako pośrednik cytatów).

Encyklopedie i bazy statków: Wikipedia ([Estlink 2](https://en.wikipedia.org/wiki/2024_Estlink_2_incident), [kable 2024](https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions), [Newnew Polar Bear](https://en.wikipedia.org/wiki/Newnew_Polar_Bear), punkty odniesienia: [Porkkala](https://en.wikipedia.org/wiki/Porkkala), [Tahkuna](https://en.wikipedia.org/wiki/Tahkuna_Lighthouse), [Långe Jan](https://en.wikipedia.org/wiki/L%C3%A5nge_Jan), [Paldiski](https://en.wikipedia.org/wiki/Paldiski)), [VesselFinder](https://www.vesselfinder.com/vessels/details/9329760), Maritime Optima ([Eagle S](https://maritimeoptima.com/public/vessels/pages/imo:9329760/mmsi:518998865/EAGLE_S.html), [NewNew Polar Bear](https://maritimeoptima.com/public/vessels/pages/imo:9313204/mmsi:477893800/NEWNEW_POLAR_BEAR.html)).

Niedostępne przy zbieraniu (paywall albo blokada): NZZ, Naval News, komunikat Business Wire (ESCA), artykuł Wikipedii o Balticconnectorze (404 pod sprawdzanym adresem).
