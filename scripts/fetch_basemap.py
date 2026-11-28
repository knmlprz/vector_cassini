#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: podkład mapy do pracy bez internetu (build offline w sieci klienta).

Pobiera raz, z siecią; aplikacja potem czyta tylko pliki z public/basemap/.

1. Natural Earth 1:10m (domena publiczna):
   - land            -> public/basemap/land.geojson     kontur lądu (podkład „Wektor”, działa zawsze)
   - populated places -> public/basemap/places.geojson  nazwy miast/portów (etykiety bez Esri)
2. Opcjonalnie (--tiles): kafle batymetrii EMODnet (CC BY 4.0) dla Bałtyku, zoom 4..--max-zoom
   -> public/basemap/tiles/emodnet/{z}/{x}/{y}.png
   Ten sam wygląd co online (przemalowanie w przeglądarce). Kafle nie trafiają do gita (.gitignore);
   OFFLINE_TILE_MAX_ZOOM w lib/basemap.ts musi odpowiadać --max-zoom.

Wyjście: public/basemap/manifest.json (źródła, licencje, liczba kafli).

Użycie:
    python3 scripts/fetch_basemap.py                 # land + places (~1 MB)
    python3 scripts/fetch_basemap.py --tiles         # + kafle EMODnet do zoomu 8 (~400 kafli)
    python3 scripts/fetch_basemap.py --tiles --max-zoom 9
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import sys
import time
from pathlib import Path

import geopandas as gpd
import requests
from shapely import set_precision
from shapely.geometry import box

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "cache" / "basemap"
OUT = ROOT / "public" / "basemap"

# trochę szerzej niż BALTIC_BBOX z fetch_seabed_data.py, żeby brzegi mapy nie były puste
BBOX = (7.0, 52.0, 33.0, 67.0)  # lon_min, lat_min, lon_max, lat_max
USER_AGENT = "VECTOR-Maritime/0.1 (CASSINI Hackathon 2026)"

NE_LAND = "https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip"
NE_PLACES = "https://naciscdn.org/naturalearth/10m/cultural/ne_10m_populated_places_simple.zip"
NE_LICENSE = "Natural Earth, public domain"
# Mniejszy = ważniejsze miasto. 0..6 daje stolice i duże porty bez zaśmiecania mapy.
PLACES_MAX_SCALERANK = 6

EMODNET_TILES = "https://tiles.emodnet-bathymetry.eu/2020/baselayer/web_mercator/{z}/{x}/{y}.png"
EMODNET_LICENSE = "EMODnet Bathymetry, CC BY 4.0 (cite: EMODnet Bathymetry Consortium)"
TILES_MIN_ZOOM = 4


def log(msg: str) -> None:
    print(f"[basemap] {msg}", flush=True)


def session() -> requests.Session:
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    return s


def download(sess: requests.Session, url: str, dest: Path, force: bool) -> Path:
    if dest.exists() and not force:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    log(f"pobieram {url}")
    r = sess.get(url, timeout=180)
    r.raise_for_status()
    dest.write_bytes(r.content)
    return dest


def write_geojson(gdf: gpd.GeoDataFrame, path: Path, precision: float) -> int:
    gdf = gdf.copy()
    gdf["geometry"] = set_precision(gdf.geometry.values, precision)
    gdf = gdf[~gdf.geometry.is_empty]
    path.write_text(gdf.to_json(drop_id=True, na="null"))
    return path.stat().st_size


def stage_land(sess, force: bool) -> dict:
    z = download(sess, NE_LAND, CACHE / "ne_10m_land.zip", force)
    land = gpd.read_file(f"zip://{z}").to_crs(4326)
    clip = box(*BBOX)
    land = land[land.intersects(clip)].copy()
    land["geometry"] = land.geometry.intersection(clip).simplify(0.002, preserve_topology=True)
    land = land[["geometry"]]
    size = write_geojson(land, OUT / "land.geojson", 1e-4)
    log(f"land.geojson: {len(land)} poligonów, {size / 1024:.0f} KB")
    return {"file": "public/basemap/land.geojson", "source": NE_LAND, "license": NE_LICENSE, "bytes": size}


def stage_places(sess, force: bool) -> dict:
    z = download(sess, NE_PLACES, CACHE / "ne_10m_populated_places_simple.zip", force)
    pl = gpd.read_file(f"zip://{z}").to_crs(4326)
    pl = pl[pl.intersects(box(*BBOX)) & (pl["scalerank"] <= PLACES_MAX_SCALERANK)].copy()
    pl = pl.rename(columns={"scalerank": "rank"})[["name", "rank", "geometry"]].sort_values("rank")
    size = write_geojson(pl, OUT / "places.geojson", 1e-4)
    log(f"places.geojson: {len(pl)} miejscowości (scalerank <= {PLACES_MAX_SCALERANK})")
    return {"file": "public/basemap/places.geojson", "source": NE_PLACES, "license": NE_LICENSE,
            "max_scalerank": PLACES_MAX_SCALERANK, "n": int(len(pl))}


def tile_range(z: int) -> tuple[range, range]:
    lon0, lat0, lon1, lat1 = BBOX
    n = 2 ** z

    def x(lon: float) -> int:
        return int((lon + 180) / 360 * n)

    def y(lat: float) -> int:
        r = math.radians(lat)
        return int((1 - math.asinh(math.tan(r)) / math.pi) / 2 * n)

    return range(x(lon0), x(lon1) + 1), range(y(lat1), y(lat0) + 1)


def stage_tiles(sess, max_zoom: int, force: bool) -> dict:
    root = OUT / "tiles" / "emodnet"
    total = sum(len(xs) * len(ys) for xs, ys in (tile_range(z) for z in range(TILES_MIN_ZOOM, max_zoom + 1)))
    log(f"kafle EMODnet z{TILES_MIN_ZOOM}..z{max_zoom}: {total}")
    ok = skipped = failed = 0
    for z in range(TILES_MIN_ZOOM, max_zoom + 1):
        xs, ys = tile_range(z)
        for x in xs:
            for y in ys:
                p = root / str(z) / str(x) / f"{y}.png"
                if p.exists() and not force:
                    skipped += 1
                    continue
                p.parent.mkdir(parents=True, exist_ok=True)
                url = EMODNET_TILES.format(z=z, x=x, y=y)
                for attempt in range(3):
                    try:
                        r = sess.get(url, timeout=60)
                        if r.ok and r.content[:4] == b"\x89PNG":
                            p.write_bytes(r.content)
                            ok += 1
                            break
                    except requests.RequestException:
                        pass
                    time.sleep(2 * (attempt + 1))
                else:
                    failed += 1
                time.sleep(0.05)  # grzecznie wobec serwera kafli
        log(f"  z{z}: gotowe ({ok} nowych, {skipped} z cache, {failed} błędów)")
    return {"dir": "public/basemap/tiles/emodnet", "source": EMODNET_TILES, "license": EMODNET_LICENSE,
            "min_zoom": TILES_MIN_ZOOM, "max_zoom": max_zoom, "bbox": BBOX,
            "n": ok + skipped, "failed": failed}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--tiles", action="store_true", help="pobierz też kafle batymetrii EMODnet")
    ap.add_argument("--max-zoom", type=int, default=8, help="maks. zoom kafli (domyślnie 8)")
    ap.add_argument("--force", action="store_true", help="pobierz ponownie mimo cache")
    a = ap.parse_args(argv)

    OUT.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    sess = session()
    manifest["land"] = stage_land(sess, a.force)
    manifest["places"] = stage_places(sess, a.force)
    if a.tiles:
        manifest["tiles"] = stage_tiles(sess, a.max_zoom, a.force)
    manifest.update({"generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                     "script": "scripts/fetch_basemap.py", "bbox": BBOX})
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n")
    log(f"manifest: {manifest_path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
