#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: pobieranie danych o dnie (głębokość, kable, rurociągi).

Zasada: API jest używane tylko OFFLINE, przez ten skrypt. Wynik to pliki
statyczne, które czyta aplikacja (bez backendu, działa air-gapped).

Źródła i sposób pobrania
------------------------
1. Głębokość: EMODnet Bathymetry DTM, WCS (API). Siatka ~115 m.
   Pobierana kafelkami 1°x1° i sklejana w jeden GeoTIFF.
2. Kable i rurociągi, EMODnet Human Activities: WFS (API).
   Na Bałtyku pokrywa praktycznie tylko wody niemieckie (BSH-CONTIS)
   oraz rurociągi.
3. Kable i rurociągi, HELCOM:
   a) AUTOMATYCZNIE: serwer map HELCOM (ArcGIS REST, BalticSea2Land), warstwa
      "PL - cable_pipeline_permitLine" = pozwolenia Urzędów Morskich na kable i rurociągi
      w wodach PL. Bierzemy tylko linie >= 2 km (reszta to przejścia przez kanały portowe).
      Pole full_name ma zepsute kodowanie polskich znaków, więc nazwy budujemy z typu i inwestora.
   b) RĘCZNIE (opcjonalnie): zbiory HOLAS 3 "Cables" / "Pipelines". Stan na 28.11.2026:
      karty metadanych poniżej zwracają "forbidden", a narzędzie pobierania HELCOM
      odpowiada "Dataset ... not found" — zbiory nie są publicznie dostępne.
      Jeśli zdobędziesz pliki (np. od data@helcom.fi), wrzuć je do:
       data/raw/helcom/cables/      <- "Cables (HOLAS 3)"
       data/raw/helcom/pipelines/   <- "Pipelines (HOLAS 3)"
   (zip albo rozpakowany .shp; skrypt bierze oba). Karty metadanych:
       https://metadata.helcom.fi/geonetwork/srv/eng/catalog.search#/metadata/9026b43c-7da8-4a8f-8854-4a4dba50fb12
       https://metadata.helcom.fi/geonetwork/srv/eng/catalog.search#/metadata/6ab8866f-4efb-4c9a-94af-b6c233034372
4. TeleGeography Submarine Cable Map: opcjonalnie (--include-telegeography).
   Licencja NIEKOMERCYJNA, tylko demo hackathonowe, nie produkt. Kable telekom. w całym
   Bałtyku (ok. 49), trasy SCHEMATYCZNE (rysowane na mapie, nie z pomiarów).
5. OpenStreetMap (Overpass API): wybrane podmorskie kable energetyczne po nazwie (OSM_CABLES).
   Trasy mapowane przez społeczność (power=cable, location=underwater); licencja ODbL.
   Estlink 2: punkty końcowe w OSM zgadzają się z Fingrid (Nikuviken/Porvoo – wybrzeże przy Aseri).
6. Ręczne rekonstrukcje (opcjonalnie): data/raw/manual/*.geojson
   Odcinki dorysowane z publicznych raportów; dostają route_quality="reconstructed".

Tożsamość obiektów
------------------
config/assets.json to rejestr chronionych obiektów (Estlink 2, C-Lion1, …): wzorce nazw, operator,
stan, benchmarki. Skrypt dopasowuje wzorce do nazw linii i wpisuje asset_id do cables.geojson.
Aplikacja i generator danych biorą geometrię obiektów WYŁĄCZNIE stąd (bez ręcznych tras w kodzie).
Id linii są stabilne między uruchomieniami: prefiks źródła + identyfikator obiektu w źródle.

Wyjście
-------
    data/derived/dtm_<region>.tif        głębokość (float32, EPSG:4326; wartości <0 = pod wodą), BATHY_REGIONS
    public/data/cables.geojson           wszystkie linie: kable + rurociągi, ze źródłem, jakością trasy i asset_id
    public/data/assets.json              obiekty z rejestru: metadane, line_ids, status dopasowania
    public/data/seabed_coverage.json     raport: pokrycie per źródło + czy są trasy z benchmarków
    public/data/manifest_seabed.json     fragment manifestu: źródła, licencje, daty pobrania

Użycie
------
    pip install geopandas shapely rasterio requests pyproj pyogrio
    python scripts/fetch_seabed_data.py                    # wszystko, głębokość dla regionów z BATHY_REGIONS
    python scripts/fetch_seabed_data.py --stage lines      # tylko kable/rurociągi + raport
    python scripts/fetch_seabed_data.py --stage bathy --region gulf_gdansk
    python scripts/fetch_seabed_data.py --offline          # tylko cache + data/raw, bez sieci

Każdy etap ma cache w data/cache/. --force pobiera od nowa.
Założenia o zewnętrznych endpointach sprawdzone 29.11.2026 (opis w manifest_seabed.json → verified);
gdy któryś przestanie działać, log podpowiada, co sprawdzić.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import shutil
import re
import sys
import time
from pathlib import Path

import geopandas as gpd
import pandas as pd
import requests
from shapely.geometry import box

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "cache"
RAW = ROOT / "data" / "raw"
DERIVED = ROOT / "data" / "derived"
PUBLIC = ROOT / "public" / "data"
REGISTRY = ROOT / "config" / "assets.json"

# lon_min, lat_min, lon_max, lat_max
BALTIC_BBOX = (9.0, 53.0, 31.0, 66.0)
# Regiony głębokości (lon_min, lat_min, lon_max, lat_max). Każdy daje osobny plik
# data/derived/dtm_<id>.tif. Kafle 1°x1° są wspólne (cache), więc regiony mogą się nakładać.
BATHY_REGIONS = {
    # Estlink 2 (Eagle S), Balticconnector (NewNew Polar Bear), wejście C-Lion1 do Helsinek
    "gulf_finland": (22.0, 59.0, 27.5, 60.8),
    # C-Lion1 i BCS East-West Interlink (Yi Peng 3): Olandia, Gotlandia, Kłajpeda
    "central_baltic": (16.0, 54.8, 22.0, 58.5),
    # pułapki: kotwicowiska i tory podejściowe Gdańska i Gdyni, farmy wiatrowe na Ławicy Słupskiej
    "gulf_gdansk": (16.5, 54.0, 19.8, 55.5),
}

# bufor wokół tras z rejestru przy wyborze kafli głębokości (stopnie; ok. 3-5 km, więcej niż bufor epizodu 2 km)
REGISTRY_TILE_BUFFER_DEG = 0.05

USER_AGENT = "VECTOR-Maritime/0.1 (CASSINI Hackathon 2026)"
HTTP_TIMEOUT = 120

# --------------------------------------------------------------------------
# Konfiguracja źródeł
# --------------------------------------------------------------------------
EMODNET_BATHY_WCS = "https://ows.emodnet-bathymetry.eu/wcs"
# "emodnet__mean" (bez roku) = najnowsze wydanie DTM. Sprawdzone 29.11.2026: GetCapabilities wskazuje dla niego
# rekord metadanych "EMODnet Digital Bathymetry (DTM 2024)" (publikacja 2024-12-31); wydania z rokiem kończą się na 2022.
EMODNET_BATHY_COVERAGE = "emodnet__mean"
EMODNET_BATHY_RELEASE = "DTM 2024"
EMODNET_BATHY_METADATA = ("https://sextant.ifremer.fr/geonetwork/srv/eng/csw?request=GetRecordById&elementSetName=full"
                          "&service=CSW&version=2.0.2&OutputSchema=http://www.isotc211.org/2005/gmd"
                          "&id=cf51df64-56f9-4a99-b1aa-36b8d7b743a1")
VERTICAL_DATUM = "LAT (EMODnet DTM); negative values = depth below the surface"
# Etykiety osi w subset= zależą od serwera; skrypt próbuje po kolei.
WCS_AXIS_CANDIDATES = [("Lat", "Long"), ("lat", "long"), ("y", "x"), ("Y", "X")]

EMODNET_HA_WFS = "https://ows.emodnet-humanactivities.eu/wfs"
EMODNET_HA_LAYERS = [
    # (typeName, kind, etykieta źródła)
    ("emodnet:bshcontiscables", "telecom", "EMODnet HA: Telecom cables DE BSH-CONTIS"),
    ("emodnet:pcablesbshcontis", "power", "EMODnet HA: Power cables DE BSH-CONTIS"),
    ("emodnet:pipelines", "pipeline", "EMODnet HA: Pipelines"),
]
EMODNET_LICENSE = "EMODnet: free reuse, cite source"

HELCOM_DIRS = {
    "cables": (RAW / "helcom" / "cables", "cable", "HELCOM HOLAS 3: Cables"),
    "pipelines": (RAW / "helcom" / "pipelines", "pipeline", "HELCOM HOLAS 3: Pipelines"),
}
HELCOM_LICENSE = 'CC-BY, cite "HELCOM HOLAS 3 Dataset (2023)"'

HELCOM_ARCGIS = "https://maps.helcom.fi/arcgis/rest/services/BalticSea2Land/BalticSea2Land/MapServer"
HELCOM_PL_PERMITS_LAYER = 71  # "PL - cable_pipeline_permitLine"
HELCOM_PL_MIN_KM = 2.0
HELCOM_PL_LABEL = "HELCOM BalticSea2Land: PL Maritime Office permits (cables and pipelines)"
HELCOM_PL_LICENSE = "HELCOM Map and Data Service; data: Polish Maritime Offices, cite source"
# cable_pip0 -> (kind, medium, etykieta typu)
HELCOM_PL_TYPES = {
    "energy": ("power", None, "Power cable"),
    "telecom": ("telecom", None, "Telecom cable"),
    "kabel_tel": ("telecom", None, "Telecom cable"),
    "gas": ("pipeline", "Gas", "Gas pipeline"),
    "gazociag": ("pipeline", "Gas", "Gas pipeline"),
}

# Publiczny, nieudokumentowany endpoint mapy (nie API z umową), więc może się zmienić bez zapowiedzi.
# Sprawdzone 29.11.2026: HTTP 200, GeoJSON ok. 0.75 MB.
TELEGEOGRAPHY_URL = "https://www.submarinecablemap.com/api/v3/cable/cable-geo.json"
TELEGEOGRAPHY_LICENSE = "CC BY-NC-SA 3.0 (NON-COMMERCIAL, demo only)"

# Co i kiedy sprawdziliśmy ręcznie w zewnętrznych serwisach (trafia do manifest_seabed.json → verified).
ENDPOINTS_VERIFIED = {
    "checked_utc": "2026-11-29T08:05:00Z",
    "emodnet_bathymetry_coverage": (
        "WCS GetCapabilities lists 'emodnet__mean' next to the dated releases 2016-2022; its metadata record is "
        "'EMODnet Digital Bathymetry (DTM 2024)', published 2024-12-31."),
    "emodnet_bathymetry_axes": "All 50 WCS tiles for the three regions downloaded on 2026-11-28 with no missing tile.",
    "telegeography_url": (
        "Unofficial public endpoint of submarinecablemap.com, not a contracted API: HTTP 200, GeoJSON about 0.75 MB. "
        "It can change without notice; the cached copy in data/cache/wfs/ keeps the build reproducible."),
}

OVERPASS_URLS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
OSM_LICENSE = "© OpenStreetMap contributors, ODbL"
OSM_LABEL = "OpenStreetMap (power=cable, underwater)"
# Nazwy dokładnie jak w tagu name=* w OSM. Kolejne kable dopisuj tutaj.
OSM_CABLES = ["HVDC Estlink 2"]

MANUAL_DIR = RAW / "manual"

# Prefiksy id linii (stabilne między uruchomieniami: prefiks + id obiektu w źródle)
SOURCE_PREFIX = {
    "EMODnet HA: Telecom cables DE BSH-CONTIS": "emodnet-tel",
    "EMODnet HA: Power cables DE BSH-CONTIS": "emodnet-pow",
    "EMODnet HA: Pipelines": "emodnet-pipe",
    "HELCOM HOLAS 3: Cables": "helcom-cab",
    "HELCOM HOLAS 3: Pipelines": "helcom-pipe",
    "HELCOM BalticSea2Land: PL Maritime Office permits (cables and pipelines)": "helcom-pl",
    "OpenStreetMap (power=cable, underwater)": "osm",
    "TeleGeography Submarine Cable Map": "tg",
    "Manual reconstruction (public reports)": "manual",
}
# Kolumny z identyfikatorem obiektu w źródle (pierwsza niepusta wygrywa)
SRC_ID_COLUMNS = ["feature_id", "gml_id", "id", "objectid", "OBJECTID", "fid"]

NAME_COLUMNS = ["name", "name_", "Name", "NAME", "cable_name", "CABLE_NAME", "nazwa", "nimi", "title", "Nimi"]


def log(msg: str) -> None:
    print(f"[seabed] {msg}", flush=True)


def session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    return s


def get_with_retry(sess: requests.Session, url: str, params: dict | None = None, tries: int = 3) -> requests.Response:
    last = None
    for i in range(tries):
        try:
            r = sess.get(url, params=params, timeout=HTTP_TIMEOUT)
            if r.status_code < 500:
                return r
            last = RuntimeError(f"HTTP {r.status_code}")
        except requests.RequestException as e:  # noqa: PERF203
            last = e
        time.sleep(2 * (i + 1))
    raise RuntimeError(f"GET {url} nie powiódł się: {last}")


# --------------------------------------------------------------------------
# 1. Głębokość (WCS)
# --------------------------------------------------------------------------
def _is_tiff(content: bytes) -> bool:
    return content[:4] in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")


def fetch_bathy_tile(sess, lon0, lat0, lon1, lat1, out: Path, axes_hint: list) -> bool:
    for lat_ax, lon_ax in ([axes_hint[0]] if axes_hint else []) + WCS_AXIS_CANDIDATES:
        params = [
            ("service", "WCS"),
            ("version", "2.0.1"),
            ("request", "GetCoverage"),
            ("coverageId", EMODNET_BATHY_COVERAGE),
            ("format", "image/tiff"),
            ("subset", f"{lat_ax}({lat0},{lat1})"),
            ("subset", f"{lon_ax}({lon0},{lon1})"),
        ]
        r = get_with_retry(sess, EMODNET_BATHY_WCS, params=params)
        if r.ok and _is_tiff(r.content):
            out.write_bytes(r.content)
            if not axes_hint or axes_hint[0] != (lat_ax, lon_ax):
                axes_hint[:] = [(lat_ax, lon_ax)]
                log(f"WCS: działające osie subset = {lat_ax}/{lon_ax}")
            return True
    return False


def stage_bathy(region: str, bbox, force: bool, offline: bool) -> dict:
    import rasterio
    from rasterio.merge import merge

    tiles_dir = CACHE / "bathy" / "tiles"
    tiles_dir.mkdir(parents=True, exist_ok=True)
    DERIVED.mkdir(parents=True, exist_ok=True)
    out = DERIVED / f"dtm_{region}.tif"

    lon_min, lat_min, lon_max, lat_max = bbox
    lons = range(math.floor(lon_min), math.ceil(lon_max))
    lats = range(math.floor(lat_min), math.ceil(lat_max))
    sess = session()
    axes_hint: list = []
    tile_paths, missing = [], []
    total = len(lons) * len(lats)
    n = 0
    for lat in lats:
        for lon in lons:
            n += 1
            p = tiles_dir / f"dtm_{lon:+04d}_{lat:+03d}.tif"
            if p.exists() and not force:
                tile_paths.append(p)
                continue
            if offline:
                missing.append(p.name)
                continue
            log(f"WCS kafel {n}/{total}: lon {lon}..{lon+1}, lat {lat}..{lat+1}")
            if fetch_bathy_tile(sess, lon, lat, lon + 1, lat + 1, p, axes_hint):
                tile_paths.append(p)
            else:
                missing.append(p.name)
                log(f"  ! brak kafla {p.name} (sprawdź EMODNET_BATHY_COVERAGE i WCS_AXIS_CANDIDATES w GetCapabilities)")

    if not tile_paths:
        log("Głębokość: brak żadnego kafla, pomijam składanie.")
        return {"status": "missing", "tiles_missing": missing}

    srcs = [rasterio.open(p) for p in tile_paths]
    try:
        mosaic, transform = merge(srcs, bounds=bbox)
        meta = srcs[0].meta.copy()
    finally:
        for s in srcs:
            s.close()
    meta.update(driver="GTiff", height=mosaic.shape[1], width=mosaic.shape[2], transform=transform,
                count=1, dtype="float32", compress="deflate", predictor=3, tiled=True)
    with rasterio.open(out, "w", **meta) as dst:
        dst.write(mosaic[0].astype("float32"), 1)

    res = abs(transform.a)
    log(f"Głębokość zapisana: {out.relative_to(ROOT)}  ({mosaic.shape[2]}x{mosaic.shape[1]} px, {res*60:.4f}' / px)")
    return {
        "region": region,
        "status": "ok" if not missing else "partial",
        "file": str(out.relative_to(ROOT)),
        "bbox": bbox,
        "size_px": [int(mosaic.shape[2]), int(mosaic.shape[1])],
        "resolution_deg": res,
        "tiles_ok": len(tile_paths),
        "tiles_missing": missing,
        "vertical_datum": VERTICAL_DATUM,
    }


def registry_tiles(buffer_deg: float = REGISTRY_TILE_BUFFER_DEG) -> list[tuple[int, int]]:
    """Kafle 1°x1°, które przecina trasa któregokolwiek obiektu z rejestru (public/data/cables.geojson z asset_id) z buforem."""
    from shapely.geometry import box, shape

    doc = json.loads((PUBLIC / "cables.geojson").read_text(encoding="utf-8"))
    need: set[tuple[int, int]] = set()
    for f in doc["features"]:
        if not f["properties"].get("asset_id") or not f.get("geometry"):
            continue
        g = shape(f["geometry"]).buffer(buffer_deg)
        x0, y0, x1, y1 = g.bounds
        for lon in range(math.floor(x0), math.ceil(x1)):
            for lat in range(math.floor(y0), math.ceil(y1)):
                if g.intersects(box(lon, lat, lon + 1, lat + 1)):
                    need.add((lon, lat))
    return sorted(need)


def stage_bathy_registry(force: bool, offline: bool) -> dict:
    """
    Głębokość wzdłuż wszystkich tras z rejestru (nie tylko 3 korytarzy): każdy potrzebny kafel 1°x1°
    trafia osobno do data/derived/dtm_registry_<lon>_<lat>.tif (silnik czyta wszystkie dtm_*.tif).
    Osobne kafle zamiast jednej mozaiki, bo trasy (np. Nord Stream) rozciągają się na cały Bałtyk.
    """
    tiles_dir = CACHE / "bathy" / "tiles"
    tiles_dir.mkdir(parents=True, exist_ok=True)
    DERIVED.mkdir(parents=True, exist_ok=True)
    sess = session()
    axes_hint: list = []
    ok, missing = [], []
    tiles = registry_tiles()
    for n, (lon, lat) in enumerate(tiles, 1):
        p = tiles_dir / f"dtm_{lon:+04d}_{lat:+03d}.tif"
        if not p.exists() or force:
            if offline:
                missing.append(p.name)
                continue
            log(f"WCS kafel {n}/{len(tiles)} (rejestr): lon {lon}..{lon+1}, lat {lat}..{lat+1}")
            if not fetch_bathy_tile(sess, lon, lat, lon + 1, lat + 1, p, axes_hint):
                missing.append(p.name)
                log(f"  ! brak kafla {p.name}")
                continue
        out = DERIVED / f"dtm_registry_{lon:+04d}_{lat:+03d}.tif"
        shutil.copyfile(p, out)
        ok.append(out.name)
    log(f"Głębokość wzdłuż tras z rejestru: {len(ok)}/{len(tiles)} kafli w data/derived/dtm_registry_*.tif")
    return {
        "region": "registry_routes", "status": "ok" if not missing else "partial",
        "files": "data/derived/dtm_registry_*.tif", "tile_deg": 1, "buffer_deg": REGISTRY_TILE_BUFFER_DEG,
        "tiles_ok": len(ok), "tiles_missing": missing, "vertical_datum": VERTICAL_DATUM,
    }


# --------------------------------------------------------------------------
# 2. Linie: kable i rurociągi
# --------------------------------------------------------------------------
def _fix_axis_order(gdf: gpd.GeoDataFrame, label: str) -> gpd.GeoDataFrame:
    """Jeśli współrzędne wyglądają na zamienione (lat w miejscu lon), zamień je."""
    if gdf.empty:
        return gdf
    minx, miny, maxx, maxy = gdf.total_bounds
    looks_swapped = (minx > 45 and maxx < 75) and (miny > -20 and maxy < 45) and not (miny > 45)
    if looks_swapped:
        import shapely

        log(f"  ! {label}: wykryto zamienione osie lat/lon, poprawiam")
        gdf = gdf.copy()
        gdf["geometry"] = shapely.transform(gdf.geometry.values, lambda c: c[:, ::-1])
    return gdf


def fetch_wfs_layer(sess, type_name: str, cache_file: Path, force: bool, offline: bool) -> gpd.GeoDataFrame | None:
    if cache_file.exists() and not force:
        return gpd.read_file(cache_file)
    if offline:
        log(f"  offline: brak cache dla {type_name}")
        return None
    feats, start, page = [], 0, 5000
    while True:
        params = {
            "service": "WFS", "version": "2.0.0", "request": "GetFeature",
            "typeNames": type_name, "outputFormat": "application/json",
            "srsName": "EPSG:4326", "count": page, "startIndex": start,
        }
        r = get_with_retry(sess, EMODNET_HA_WFS, params=params)
        if not r.ok or "json" not in r.headers.get("content-type", ""):
            if start == 0:
                log(f"  ! {type_name}: HTTP {r.status_code}, {r.text[:200]!r}")
                return None
            break
        batch = r.json().get("features", [])
        feats.extend(batch)
        if len(batch) < page:
            break
        start += page
    fc = {"type": "FeatureCollection", "features": feats}
    cache_file.write_text(json.dumps(fc))
    return gpd.read_file(cache_file)


def fetch_arcgis_layer(sess, url: str, cache_file: Path, force: bool, offline: bool) -> gpd.GeoDataFrame | None:
    """ArcGIS REST MapServer/<id>/query -> GeoJSON. Serwer HELCOM nie obsługuje stronicowania
    (maxRecordCount = 10000), więc jedno zapytanie; przy obcięciu wyniku tylko ostrzegamy."""
    if cache_file.exists() and not force:
        return gpd.read_file(cache_file)
    if offline:
        log(f"  offline: brak cache dla {url}")
        return None
    params = {"where": "1=1", "outFields": "*", "outSR": 4326, "f": "geojson"}
    r = get_with_retry(sess, f"{url}/query", params=params)
    if not r.ok:
        log(f"  ! ArcGIS HTTP {r.status_code}: {r.text[:200]!r}")
        return None
    js = r.json()
    if "error" in js:
        log(f"  ! ArcGIS: {js['error']}")
        return None
    feats = js.get("features", [])
    if js.get("exceededTransferLimit") or js.get("properties", {}).get("exceededTransferLimit"):
        log(f"  ! ArcGIS: wynik obcięty do {len(feats)} obiektów (limit serwera)")
    cache_file.write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    return gpd.read_file(cache_file)


def fetch_osm_cables(names: list[str], cache_file: Path, force: bool, offline: bool) -> gpd.GeoDataFrame | None:
    """Overpass: kable podmorskie o podanych nazwach; odcinki (way) scalane po nazwie w MultiLineString."""
    from shapely.geometry import LineString
    from shapely.ops import linemerge

    if cache_file.exists() and not force:
        js = json.loads(cache_file.read_text())
    elif offline:
        log("  offline: brak cache dla OSM")
        return None
    else:
        lon0, lat0, lon1, lat1 = BALTIC_BBOX
        rx = "|".join(re.escape(n) for n in names)
        q = (f'[out:json][timeout:180];way["power"="cable"]["location"~"underwater|submarine"]'
             f'["name"~"^({rx})$"]({lat0},{lon0},{lat1},{lon1});out tags geom;')
        js = None
        sess = session()
        for attempt in range(4):
            url = OVERPASS_URLS[attempt % len(OVERPASS_URLS)]
            try:
                r = sess.post(url, data={"data": q}, timeout=240)
                if r.ok and r.text.lstrip().startswith("{"):
                    js = r.json()
                    break
                log(f"  ! Overpass {url}: HTTP {r.status_code} (serwer zajęty?), ponawiam")
            except requests.RequestException as e:
                log(f"  ! Overpass {url}: {e}")
            time.sleep(15 * (attempt + 1))
        if js is None:
            return None
        cache_file.write_text(json.dumps(js))
    groups: dict[str, list] = {}
    tags: dict[str, dict] = {}
    for el in js.get("elements", []):
        g = el.get("geometry") or []
        if len(g) < 2:
            continue
        n = el["tags"]["name"]
        groups.setdefault(n, []).append(LineString([(p["lon"], p["lat"]) for p in g]))
        tags[n] = el["tags"]
    rows = []
    for n, lines in groups.items():
        t = tags[n]
        rows.append({"name": n, "voltage": t.get("voltage"), "operator": t.get("operator"),
                     "status": "inUse", "geometry": linemerge(lines)})
    missing = sorted(set(names) - set(groups))
    if missing:
        log(f"  ! OSM: nie znaleziono {missing}")
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=4326) if rows else None


def normalize_pl_permits(raw: gpd.GeoDataFrame | None) -> gpd.GeoDataFrame:
    """Pozwolenia UM: tylko linie >= HELCOM_PL_MIN_KM, nazwy z typu + inwestora (full_name ma zepsute kodowanie)."""
    if raw is None or raw.empty:
        return normalize(None, "cable", HELCOM_PL_LABEL, "", HELCOM_PL_LICENSE, "permit")
    raw = raw.set_crs(4326) if raw.crs is None else raw.to_crs(4326)
    km = raw.to_crs(3035).length / 1000.0
    raw = raw[km >= HELCOM_PL_MIN_KM].copy()
    def classify(row) -> tuple:
        key = row.get("cable_pip0") or "other"
        if key in HELCOM_PL_TYPES:
            return HELCOM_PL_TYPES[key]
        # "other": np. Baltic Pipe (inwestor baltic_gas) — rozpoznaj gazociąg po inwestorze
        if re.search(r"gaz|gas|pgnig", str(row.get("investor_i") or ""), re.I):
            return HELCOM_PL_TYPES["gas"]
        return None  # nieznany typ (np. wyloty kanalizacji) — pomijamy

    cls = raw.apply(classify, axis=1)
    raw = raw[cls.notna()].copy()

    cls = cls[cls.notna()]
    raw["_kind"] = [c[0] for c in cls]
    raw["_medium"] = [c[1] for c in cls]
    raw["_label"] = [c[2] for c in cls]
    parts = []
    for (kind, label), grp in raw.groupby(["_kind", "_label"]):
        medium = grp["_medium"].iloc[0]
        grp = grp.copy()
        inv = grp["investor_i"].fillna("").str.replace("_", " ").str.strip()
        grp["name"] = [f"{label} · {i}" if i else label for i in inv]
        # "permit": przebieg z decyzji UM — dotyczy też obiektów dawno zbudowanych (SwePol, Baltic Pipe),
        # więc stanu eksploatacji nie zgadujemy; nieaktualne pozwolenie -> OutOfUse
        g = normalize(grp, kind, HELCOM_PL_LABEL, f"layer {HELCOM_PL_PERMITS_LAYER}", HELCOM_PL_LICENSE, "permit")
        g["medium"] = medium
        g["status"] = grp["permit_sta"].map({"nieaktualne": "OutOfUse"}).values
        parts.append(g)
    return gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), crs=4326) if parts else \
        normalize(None, "cable", HELCOM_PL_LABEL, "", HELCOM_PL_LICENSE, "permit")


def _read_vector_dir(d: Path) -> list[tuple[str, gpd.GeoDataFrame]]:
    out = []
    if not d.exists():
        return out
    for p in sorted(d.iterdir()):
        try:
            if p.suffix.lower() == ".zip":
                out.append((p.name, gpd.read_file(f"zip://{p}")))
            elif p.suffix.lower() in (".shp", ".geojson", ".json", ".gpkg"):
                out.append((p.name, gpd.read_file(p)))
        except Exception as e:  # noqa: BLE001
            log(f"  ! nie mogę wczytać {p}: {e}")
    return out


def _pick_name(row: pd.Series) -> str | None:
    for c in NAME_COLUMNS:
        if c in row and isinstance(row[c], str) and row[c].strip():
            return row[c].strip()
    return None


def _text_blob(row: pd.Series) -> str:
    return " | ".join(str(v) for k, v in row.items() if k != "geometry" and isinstance(v, str) and v.strip())


def _guess_cable_kind(blob: str) -> str:
    b = blob.lower()
    if re.search(r"power|electric|hvdc|hvac|energy|sähkö|kV\b", b, re.I):
        return "power"
    if re.search(r"telecom|fibre|fiber|optic|communication|tele", b):
        return "telecom"
    return "cable"


def _pick_src_id(row: pd.Series) -> str | None:
    for c in SRC_ID_COLUMNS:
        v = row.get(c)
        if v is not None and not (isinstance(v, float) and math.isnan(v)) and str(v).strip():
            return str(v).strip()
    return None


def normalize(gdf: gpd.GeoDataFrame, kind: str, source: str, layer: str, license_: str,
              base_quality: str) -> gpd.GeoDataFrame:
    if gdf is None or gdf.empty:
        return gpd.GeoDataFrame(columns=["src_id", "name", "kind", "source", "source_layer", "license",
                                         "route_quality", "attrs", "medium", "status", "geometry"],
                                geometry="geometry", crs=4326)
    if gdf.crs is None:
        gdf = gdf.set_crs(4326)
    gdf = gdf.to_crs(4326)
    gdf = _fix_axis_order(gdf, layer)
    gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty]
    gdf = gdf[gdf.geom_type.isin(["LineString", "MultiLineString", "Polygon", "MultiPolygon"])]
    rows = []
    for _, r in gdf.iterrows():
        blob = _text_blob(r)
        k = _guess_cable_kind(blob) if kind == "cable" else kind
        rows.append({
            "src_id": _pick_src_id(r),
            "name": _pick_name(r),
            "kind": k,
            "source": source,
            "source_layer": layer,
            "license": license_,
            "route_quality": base_quality,
            "attrs": blob[:500],
            # medium (Gas/Water/Sewage…) i status (inUse/OutOfUse/Planned…) — do filtrowania w UI
            "medium": r["medium"] if isinstance(r.get("medium"), str) else None,
            "status": r["status"] if isinstance(r.get("status"), str) else None,
            "geometry": r.geometry,
        })
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=4326)


def mark_schematic(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Linia z bardzo małą liczbą wierzchołków na długim odcinku to raczej schemat niż rzeczywista trasa."""
    if gdf.empty:
        return gdf
    metric = gdf.to_crs(3035)
    lengths_km = metric.length / 1000.0

    def n_vertices(g):
        if g.geom_type == "LineString":
            return len(g.coords)
        if g.geom_type == "MultiLineString":
            return sum(len(p.coords) for p in g.geoms)
        return 999

    nv = gdf.geometry.apply(n_vertices)
    per_km = nv / lengths_km.clip(lower=0.001)
    schematic = (lengths_km > 5) & ((nv <= 2) | (per_km < 0.05))
    gdf = gdf.copy()
    gdf.loc[schematic & (gdf.route_quality == "reported"), "route_quality"] = "schematic"
    gdf["length_km"] = lengths_km.round(1)
    return gdf


def stage_lines(bbox, force: bool, offline: bool, include_tg: bool) -> tuple[gpd.GeoDataFrame, dict]:
    (CACHE / "wfs").mkdir(parents=True, exist_ok=True)
    sess = session()
    parts, sources = [], []

    # 2a. EMODnet WFS
    for type_name, kind, label in EMODNET_HA_LAYERS:
        log(f"EMODnet WFS: {type_name}")
        cache_file = CACHE / "wfs" / (type_name.replace(":", "_") + ".geojson")
        raw = fetch_wfs_layer(sess, type_name, cache_file, force, offline)
        g = normalize(raw, kind, label, type_name, EMODNET_LICENSE, "reported")
        parts.append(g)
        sources.append({"source": label, "method": "WFS (API)", "url": EMODNET_HA_WFS,
                        "layer": type_name, "license": EMODNET_LICENSE,
                        "status": "ok" if raw is not None else "failed"})

    # 2b. HELCOM (ręcznie pobrane)
    for key, (d, kind, label) in HELCOM_DIRS.items():
        files = _read_vector_dir(d)
        if not files:
            log(f"HELCOM {key}: brak plików w {d.relative_to(ROOT)} (pobierz ręcznie, patrz nagłówek skryptu)")
            sources.append({"source": label, "method": "manual download", "license": HELCOM_LICENSE,
                            "status": "missing", "expected_dir": str(d.relative_to(ROOT))})
            continue
        for fname, raw in files:
            log(f"HELCOM {key}: {fname} ({len(raw)} obiektów, CRS {raw.crs})")
            g = normalize(raw, kind, label, fname, HELCOM_LICENSE, "reported")
            # Polska w HOLAS 3 zgłosiła trasy PLANOWANE (decyzje lokalizacyjne 2016–2021)
            pl = g["attrs"].str.contains(r"\bPoland\b|\bPL\b|Polska", case=False, regex=True, na=False)
            g.loc[pl, "route_quality"] = "planned"
            parts.append(g)
            sources.append({"source": label, "method": "manual download", "file": fname,
                            "license": HELCOM_LICENSE, "status": "ok"})

    # 2b'. HELCOM ArcGIS: polskie pozwolenia na kable i rurociągi
    log(f"HELCOM ArcGIS: warstwa {HELCOM_PL_PERMITS_LAYER} (PL pozwolenia)")
    raw = fetch_arcgis_layer(sess, f"{HELCOM_ARCGIS}/{HELCOM_PL_PERMITS_LAYER}",
                             CACHE / "wfs" / "helcom_pl_permits.geojson", force, offline)
    g = normalize_pl_permits(raw)
    parts.append(g)
    sources.append({"source": HELCOM_PL_LABEL, "method": "ArcGIS REST (API)",
                    "url": f"{HELCOM_ARCGIS}/{HELCOM_PL_PERMITS_LAYER}", "license": HELCOM_PL_LICENSE,
                    "min_length_km": HELCOM_PL_MIN_KM, "n": int(len(g)),
                    "status": "ok" if raw is not None else "failed"})

    # 2b''. OpenStreetMap: wybrane kable energetyczne
    log(f"OpenStreetMap (Overpass): {', '.join(OSM_CABLES)}")
    raw = fetch_osm_cables(OSM_CABLES, CACHE / "wfs" / "osm_cables.json", force, offline)
    g = normalize(raw, "power", OSM_LABEL, "overpass", OSM_LICENSE, "community")
    parts.append(g)
    sources.append({"source": OSM_LABEL, "method": "Overpass API", "license": OSM_LICENSE,
                    "names": OSM_CABLES, "n": int(len(g)), "status": "ok" if raw is not None else "failed"})

    # 2c. TeleGeography (opcjonalnie)
    if include_tg:
        cache_file = CACHE / "wfs" / "telegeography_cable_geo.geojson"
        raw = None
        if cache_file.exists() and not force:
            raw = gpd.read_file(cache_file)
        elif not offline:
            log("TeleGeography: pobieram (licencja NC, tylko demo)")
            r = get_with_retry(sess, TELEGEOGRAPHY_URL)
            if r.ok:
                cache_file.write_bytes(r.content)
                raw = gpd.read_file(cache_file)
            else:
                log(f"  ! TeleGeography HTTP {r.status_code} (sprawdź TELEGEOGRAPHY_URL: endpoint jest nieoficjalny)")
        g = normalize(raw, "telecom", "TeleGeography Submarine Cable Map", "cable-geo", TELEGEOGRAPHY_LICENSE,
                      "schematic")
        parts.append(g)
        sources.append({"source": "TeleGeography Submarine Cable Map", "method": "HTTP JSON",
                        "url": TELEGEOGRAPHY_URL, "license": TELEGEOGRAPHY_LICENSE,
                        "status": "ok" if raw is not None else "failed"})

    # 2d. Ręczne rekonstrukcje
    for fname, raw in _read_vector_dir(MANUAL_DIR):
        log(f"Rekonstrukcja ręczna: {fname} ({len(raw)} obiektów)")
        kind = "cable"
        g = normalize(raw, kind, "Manual reconstruction (public reports)", fname,
                      "own work; cite reports in attrs", "reconstructed")
        parts.append(g)
        sources.append({"source": "Manual reconstruction", "file": fname, "status": "ok"})

    parts = [p for p in parts if not p.empty]
    if not parts:
        log("Brak jakichkolwiek linii.")
        return gpd.GeoDataFrame(geometry=[], crs=4326), {"sources": sources}

    allg = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), crs=4326)
    clip_poly = box(*bbox)
    allg = allg[allg.intersects(clip_poly)].copy()
    allg["geometry"] = allg.geometry.intersection(clip_poly)
    allg = allg[~allg.geometry.is_empty]
    allg = mark_schematic(allg)
    allg.insert(0, "id", stable_ids(allg))
    allg = allg.drop(columns=["src_id"])
    return allg, {"sources": sources}


def _slug(v: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", v.lower()).strip("-")[:48] or "x"


def stable_ids(g: gpd.GeoDataFrame) -> list[str]:
    """Id linii: prefiks źródła + id obiektu w źródle (albo nazwa, albo skrót geometrii).
    Dzięki temu id nie zależy od kolejności pobrania i można się do niego odwoływać z konfiguracji."""
    out, seen = [], set()
    for r in g.itertuples():
        prefix = SOURCE_PREFIX.get(r.source, _slug(r.source))
        if isinstance(r.src_id, str) and r.src_id:
            key = _slug(r.src_id)
        elif isinstance(r.name, str) and r.name:
            key = _slug(r.name)
        else:
            key = hashlib.sha1(r.geometry.wkb).hexdigest()[:10]
        lid, n = f"{prefix}-{key}", 2
        while lid in seen:
            lid, n = f"{prefix}-{key}-{n}", n + 1
        seen.add(lid)
        out.append(lid)
    return out


# --------------------------------------------------------------------------
# 2'. Rejestr obiektów (config/assets.json) -> asset_id
# --------------------------------------------------------------------------
def load_registry() -> list[dict]:
    if not REGISTRY.exists():
        log(f"  ! brak rejestru {REGISTRY.relative_to(ROOT)}: linie bez asset_id")
        return []
    return json.loads(REGISTRY.read_text(encoding="utf-8"))["assets"]


def assign_assets(lines: gpd.GeoDataFrame, registry: list[dict]) -> tuple[gpd.GeoDataFrame, list[dict]]:
    """Wpisuje asset_id do linii pasujących do wzorców rejestru i buduje listę obiektów do assets.json.
    Linia może należeć tylko do jednego obiektu; konflikt jest zgłaszany, wygrywa wcześniejszy wpis."""
    lines = lines.copy()
    lines["asset_id"] = None
    names = lines["name"].fillna("")
    out = []
    for a in registry:
        mask = pd.Series(False, index=lines.index)
        for pat in a["patterns"]:
            mask |= names.str.contains(pat, flags=re.I, regex=True)
        taken = mask & lines["asset_id"].notna()
        if taken.any():
            log(f"  ! {a['id']}: linie już przypisane do innego obiektu: {list(lines.loc[taken, 'id'])}")
        mask &= lines["asset_id"].isna()
        lines.loc[mask, "asset_id"] = a["id"]
        hit = lines[mask]
        rec = {k: a.get(k) for k in ("id", "name", "kind", "operator", "year", "note", "benchmark")}
        rec["state"] = a.get("state", "active")
        rec["status"] = "FOUND" if not hit.empty else "MISSING"
        rec["line_ids"] = list(hit["id"])
        rec["sources"] = sorted(set(hit["source"]))
        rec["route_quality"] = sorted(set(hit["route_quality"]))
        # linie jednego obiektu mogą się pokrywać (np. odcinek DE z BSH + cała trasa schematyczna), więc nie sumujemy
        rec["length_km"] = float(hit["length_km"].max()) if not hit.empty else None
        out.append(rec)
        log(f"  obiekt {a['id']:16s} {rec['status']:8s} {', '.join(rec['line_ids'])[:80]}")
    return lines, out


# --------------------------------------------------------------------------
# 3. Raport pokrycia i benchmarki
# --------------------------------------------------------------------------
def coverage_report(lines: gpd.GeoDataFrame, registry: list[dict]) -> dict:
    """Benchmarki = obiekty z rejestru z polem benchmark. Szukane po wzorcach nazw,
    a jeśli nic nie pasuje, to po liniach przechodzących przez przybliżony korytarz."""
    benchmarks = [a for a in registry if a.get("benchmark")]
    rep = {"generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
    if lines.empty:
        rep["by_source"] = []
        rep["benchmarks"] = [{"id": b["id"], "label": b["benchmark"]["label"], "status": "MISSING"} for b in benchmarks]
        return rep

    by = (lines.groupby(["source", "kind", "route_quality"])
          .agg(n=("id", "count"), km=("length_km", "sum")).reset_index())
    rep["by_source"] = [
        {**r, "km": round(float(r["km"]), 1), "n": int(r["n"])} for r in by.to_dict(orient="records")
    ]

    bench = []
    for b in benchmarks:
        label = b["benchmark"]["label"]
        mask = pd.Series(False, index=lines.index)
        for pat in b["patterns"]:
            mask |= lines["name"].fillna("").str.contains(pat, flags=re.I, regex=True)
        hits = lines[mask]
        if not hits.empty:
            bench.append({
                "id": b["id"], "label": label, "status": "FOUND_BY_NAME",
                "matches": [
                    {"id": r.id, "name": r.name, "source": r.source, "route_quality": r.route_quality,
                     "length_km": r.length_km}
                    for r in hits.itertuples()
                ][:10],
            })
            continue
        corr = box(*b["benchmark"]["corridor"])
        cand = lines[lines.intersects(corr) & lines.kind.isin([b["kind"], "cable"])]
        bench.append({
            "id": b["id"], "label": label,
            "status": "CANDIDATES_IN_CORRIDOR" if not cand.empty else "MISSING",
            "note": "Brak trafienia po nazwie. Sprawdź kandydatów na mapie albo dorysuj trasę do data/raw/manual/.",
            "candidates": [
                {"id": r.id, "name": r.name, "source": r.source, "kind": r.kind, "length_km": r.length_km}
                for r in cand.itertuples()
            ][:15],
        })
    rep["benchmarks"] = bench
    return rep


def print_report(rep: dict) -> None:
    log("=" * 60)
    log("POKRYCIE")
    for r in rep.get("by_source", []):
        log(f"  {r['source'][:45]:45s} {r['kind']:9s} {r['route_quality']:13s} n={r['n']:5d}  {r['km']:9.1f} km")
    log("BENCHMARKI")
    for b in rep.get("benchmarks", []):
        extra = ""
        if b["status"] == "FOUND_BY_NAME":
            extra = ", ".join(f"{m['name']} [{m['source'][:20]}]" for m in b["matches"][:3])
        elif b["status"] == "CANDIDATES_IN_CORRIDOR":
            extra = f"{len(b['candidates'])} kandydatów w korytarzu"
        log(f"  {b['status']:24s} {b['label']}  {extra}")
    log("=" * 60)


# --------------------------------------------------------------------------
def write_geojson(gdf: gpd.GeoDataFrame, path: Path, precision: int = 5, simplify_deg: float = 1e-4) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    gdf = gdf.copy()
    from shapely import set_precision

    # Uproszczenie ~10 m: BSH-CONTIS ma po kilkadziesiąt tys. wierzchołków na kabel (plik >19 MB).
    gdf["geometry"] = gdf.geometry.simplify(simplify_deg, preserve_topology=False)
    gdf["geometry"] = set_precision(gdf.geometry.values, 10 ** -precision)
    gdf = gdf[~gdf.geometry.is_empty]
    path.write_text(gdf.to_json(drop_id=True, na="null"))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stage", choices=["all", "bathy", "lines"], default="all")
    ap.add_argument("--region", choices=list(BATHY_REGIONS) + ["registry"], action="append",
                    help="region głębokości (można powtórzyć); domyślnie wszystkie; registry = kafle wzdłuż wszystkich tras z rejestru")
    ap.add_argument("--include-telegeography", action="store_true", help="dodaj TeleGeography (licencja NC)")
    ap.add_argument("--offline", action="store_true", help="bez sieci: tylko cache i data/raw")
    ap.add_argument("--force", action="store_true", help="ignoruj cache i pobierz ponownie")
    a = ap.parse_args(argv)

    # Scalanie z poprzednim manifestem: uruchomienie jednego etapu nie kasuje sekcji drugiego.
    manifest_path = PUBLIC / "manifest_seabed.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    manifest.update({"generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                     "script": "scripts/fetch_seabed_data.py", "baltic_bbox": BALTIC_BBOX})

    if a.stage in ("all", "bathy"):
        regions = manifest.get("bathymetry", {}).get("regions", {})
        if not isinstance(regions, dict):
            regions = {}
        for region in a.region or [*BATHY_REGIONS, "registry"]:
            if region == "registry":
                log("Etap: głębokość wzdłuż tras z rejestru")
                regions[region] = stage_bathy_registry(a.force, a.offline)
                continue
            bbox = BATHY_REGIONS[region]
            log(f"Etap: głębokość, region {region}, bbox={bbox}")
            regions[region] = stage_bathy(region, bbox, a.force, a.offline)
        manifest["bathymetry"] = {
            "source": "EMODnet Bathymetry DTM", "method": "WCS (API)", "url": EMODNET_BATHY_WCS,
            "coverage": EMODNET_BATHY_COVERAGE, "release": EMODNET_BATHY_RELEASE,
            "metadata_url": EMODNET_BATHY_METADATA, "license": EMODNET_LICENSE,
            "vertical_datum": VERTICAL_DATUM,
            "regions": regions,
        }

    if a.stage in ("all", "lines"):
        log("Etap: kable i rurociągi")
        lines, meta = stage_lines(BALTIC_BBOX, a.force, a.offline, a.include_telegeography)
        registry = load_registry()
        log(f"Rejestr obiektów: {REGISTRY.relative_to(ROOT)} ({len(registry)})")
        lines, assets = assign_assets(lines, registry)
        out = PUBLIC / "cables.geojson"
        write_geojson(lines, out)
        log(f"Zapisano {out.relative_to(ROOT)}: {len(lines)} linii")
        assets_doc = {
            "schema_version": 1,
            "generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            "registry": str(REGISTRY.relative_to(ROOT)),
            "assets": assets,
        }
        (PUBLIC / "assets.json").write_text(json.dumps(assets_doc, ensure_ascii=False, indent=1) + "\n")
        log(f"Zapisano public/data/assets.json: {sum(x['status'] == 'FOUND' for x in assets)}/{len(assets)} obiektów znalezionych")
        rep = coverage_report(lines, registry)
        (PUBLIC / "seabed_coverage.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2))
        print_report(rep)
        manifest["lines"] = {"file": str(out.relative_to(ROOT)), "n": int(len(lines)), **meta}
        if a.include_telegeography:
            manifest["lines"]["warning"] = "Contains TeleGeography data under a non-commercial (NC) license: not for a commercial product."

    manifest["verified"] = ENDPOINTS_VERIFIED
    PUBLIC.mkdir(parents=True, exist_ok=True)
    (PUBLIC / "manifest_seabed.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    log(f"Manifest: {(PUBLIC / 'manifest_seabed.json').relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())