# V.E.C.T.O.R. Maritime

Triage statków nad kablami i rurociągami na dnie Bałtyku. CASSINI Hackathon, Warszawa 2026, wyzwanie #3.
Pełny opis projektu: [docs/VECTOR_MARITIME_zarys.md](docs/VECTOR_MARITIME_zarys.md).

## Uruchomienie

```bash
npm install
npm run dev               # http://localhost:3000
npm run build             # statyczny eksport do out/ (Vercel albo dowolny serwer plików)
npm run build:offline     # to samo bez żadnych zapytań do internetu (wymaga npm run data:basemap)
npm start                 # serwuje out/ na porcie 3000
npm test                  # Vitest: walidacja kontraktu plików kontekstu (lib/data/validate.ts)
```

Dane w `public/data/` generują skrypty (uruchamiane z siecią, wynik jest commitowany):

| Komenda | Co robi |
|---|---|
| `python3 scripts/fetch_seabed_data.py --include-telegeography` | kable, rurociągi, głębokość, `assets.json` z rejestru `config/assets.json` |
| `python3 scripts/fetch_traps.py` | pułapki: farmy wiatrowe, platformy, porty, kotwicowiska, tory |
| `python3 scripts/sentinel1_search.py` | przeloty Sentinel-1 w oknach z `config/windows.json` |
| `python3 scripts/fetch_sea_state.py` | stan morza z Copernicus Marine |
| `npm run data:mock` | dane przykładowe statków (fikcyjne) + `manifest.json` |
| `python3 scripts/scoring/run_scoring.py` | Cable Risk Score z `config/scoring_config.json` dla śladów; potem `npm run data:manifest` (opis: [docs/SCORING.md](docs/SCORING.md)) |
| `python3 scripts/ais/build_snapshot.py` | prawdziwy snapshot z nagrań AIS (`data/ais/raw/`): `tracks/snapshot.json`, karty statków, `ais_snapshot_summary.json`; potem `run_scoring.py --tracks data/derived/ais_tracks_full.json` |
| `python3 scripts/validation/benchmark_cards.py` | karty benchmarków (`benchmark_cards` w `alerts_deck.json`), po `run_scoring.py` |
| `python3 scripts/validation/run_validation.py` | walidacja zamrożonego wyniku: benchmarki, strefy normalnego ruchu, fałszywe alarmy, Monte Carlo ([docs/VALIDATION_REPORT.md](docs/VALIDATION_REPORT.md)) |
| `python3 scripts/grid/build_grid.py` | siatka ryzyka `scan_grid.bin` + `scan_grid.meta.json` (układ binarny w pliku meta) |
| `npm run data:basemap` | podkład offline: kontur lądu, miejscowości, kafle batymetrii |

## Źródła

Każde nowe źródło danych dopisujemy tutaj: link, do czego go używamy, który skrypt je pobiera i na jakiej licencji.
Szczegóły pobrania (daty, liczby obiektów) zapisuje `public/data/manifest.json`.

### Dane

| Źródło | Do czego | Skrypt | Licencja |
|---|---|---|---|
| [EMODnet Bathymetry](https://emodnet.ec.europa.eu/en/bathymetry), DTM przez [WCS](https://ows.emodnet-bathymetry.eu/wcs) | głębokość i zasięg kotwicy (siatka ok. 115 m) | `fetch_seabed_data.py` | swobodne użycie z podaniem źródła |
| [EMODnet Human Activities](https://emodnet.ec.europa.eu/en/human-activities), [WFS](https://ows.emodnet-humanactivities.eu/wfs): kable BSH-CONTIS (DE), rurociągi | trasy kabli i rurociągów | `fetch_seabed_data.py` | swobodne użycie z podaniem źródła |
| EMODnet Human Activities, WFS: farmy wiatrowe, platformy offshore, główne porty | pułapki (legalny powolny ruch) | `fetch_traps.py` | swobodne użycie z podaniem źródła |
| [HELCOM Map and Data Service](https://maps.helcom.fi/website/mapservice/), [ArcGIS BalticSea2Land](https://maps.helcom.fi/arcgis/rest/services/BalticSea2Land/BalticSea2Land/MapServer), warstwa 71 | kable i rurociągi z pozwoleń Urzędów Morskich (wody PL), m.in. SwePol | `fetch_seabed_data.py` | z podaniem źródła (HELCOM, Urzędy Morskie) |
| HELCOM HOLAS 3: [Cables](https://metadata.helcom.fi/geonetwork/srv/eng/catalog.search#/metadata/9026b43c-7da8-4a8f-8854-4a4dba50fb12), [Pipelines](https://metadata.helcom.fi/geonetwork/srv/eng/catalog.search#/metadata/6ab8866f-4efb-4c9a-94af-b6c233034372) | opcjonalnie, pliki pobierane ręcznie (obecnie niedostępne publicznie) | `fetch_seabed_data.py` | CC BY |
| [OpenStreetMap](https://www.openstreetmap.org/) przez [Overpass API](https://overpass-api.de/) | trasa Estlink 2 (`power=cable`) | `fetch_seabed_data.py` | [ODbL](https://www.openstreetmap.org/copyright) |
| [OpenSeaMap](https://www.openseamap.org/) / OSM `seamark:type` przez Overpass API | kotwicowiska, tory wodne, systemy rozgraniczenia ruchu (pułapki) | `fetch_traps.py` | [ODbL](https://www.openstreetmap.org/copyright) |
| [TeleGeography Submarine Cable Map](https://www.submarinecablemap.com/) | trasy kabli telekom. poza DE, w tym C-Lion1, BCS, NordBalt (schematyczne) | `fetch_seabed_data.py --include-telegeography` | CC BY-NC-SA 3.0: **tylko niekomercyjnie, demo** |
| [Copernicus Sentinel-1](https://sentinels.copernicus.eu/web/sentinel/missions/sentinel-1) IW GRD z [Copernicus Data Space Ecosystem](https://dataspace.copernicus.eu/) ([katalog OData](https://catalogue.dataspace.copernicus.eu/odata/v1/Products)) | przeloty radaru w oknach benchmarków i dnia demo | `sentinel1_search.py` | [Copernicus: wolne i otwarte](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) (cytować „contains modified Copernicus Sentinel data”) |
| [Copernicus Marine Service](https://marine.copernicus.eu/), model falowania Bałtyku (`cmems_mod_bal_wav_my_PT1H-i`, `cmems_mod_bal_wav_anfc_PT1H-i`) | stan morza: Response Fit, blind spots | `fetch_sea_state.py` | wolne, cytować „E.U. Copernicus Marine Service Information” |
| [aisstream.io](https://aisstream.io) | strumień AIS nagrywany przez nas (brak historii w usłudze) | `scripts/ais/record_ais.py` | [warunki serwisu](https://aisstream.io/) |

Statki i incydenty w `alerts_deck.json` są obecnie **fikcyjne** (`scripts/mock/build_mock.ts`); ich trasy są zakotwiczone w prawdziwej geometrii kabli z tabeli powyżej.

### Podkład mapy

| Źródło | Do czego | Licencja |
|---|---|---|
| [EMODnet Bathymetry](https://emodnet.ec.europa.eu/en/bathymetry), kafle `tiles.emodnet-bathymetry.eu` | podkład „Batymetria” i „Grafit” (online; offline kafle lokalne z `fetch_basemap.py`) | swobodne użycie z podaniem źródła |
| [Natural Earth](https://www.naturalearthdata.com/) 1:10m: [land](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-land/), [populated places](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) | podkład „Wektor” i etykiety miejscowości offline | domena publiczna |
| [Esri World Dark Gray Reference](https://www.arcgis.com/home/item.html?id=a284a9b99b3446a3910d4144a50990f6) | etykiety na podkładach online | [warunki Esri](https://www.esri.com/en-us/legal/terms/full-master-agreement) |
| [Sentinel-2 cloudless 2023 by EOX](https://s2maps.eu/) | podkład „Sentinel-2” (tylko online) | CC BY-NC-SA 4.0: niekomercyjnie, sprawdzić przed produktem |

### Oprogramowanie i fonty

- [Next.js](https://nextjs.org/), [React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/), [Leaflet](https://leafletjs.com/)
- Testy: [Vitest](https://vitest.dev/) (MIT), tylko w devDependencies
- Python: [GeoPandas](https://geopandas.org/), [Shapely](https://shapely.readthedocs.io/), [rasterio](https://rasterio.readthedocs.io/), [requests](https://requests.readthedocs.io/), [copernicusmarine](https://pypi.org/project/copernicusmarine/), [NumPy](https://numpy.org/) (BSD) i [pyproj](https://pyproj4.github.io/pyproj/) (MIT) w silniku wyniku `scripts/scoring/`
- Kody AIS (typ statku, wartości „niedostępne”) wg [ITU-R M.1371](https://www.itu.int/rec/R-REC-M.1371); użyte w `config/scoring_config.json`
- Bandera z MMSI wg tabeli MID z [ITU MARS](https://www.itu.int/en/ITU-R/terrestrial/fmd/Pages/mid.aspx) (dane referencyjne ITU), w `scripts/ais/build_snapshot.py`
- Fonty [IBM Plex Sans](https://github.com/IBM/plex) i [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), [SIL Open Font License 1.1](https://openfontlicense.org/), pliki w `public/fonts/`

### Literatura i kontekst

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
- Duński urząd morski, polityka danych AIS: https://dma.dk/safety-at-sea/navigational-information/ais-data/ais-data-management-policy-
