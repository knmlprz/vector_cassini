#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: pułapki (miejsca, gdzie powolny ruch nad kablem jest NORMALNY).

Pułapka zeruje Cable Risk Score (zarys, sekcja 5) albo zmienia kategorię
(kuter = "ryzyko przypadkowe"; to rozpoznajemy po typie statku w AIS, nie tutaj).

Źródła
------
1. EMODnet Human Activities (WFS, API):
   - emodnet:windfarmspoly   farmy wiatrowe (poligony; statki serwisowe krążą powoli)
   - emodnet:platforms       instalacje offshore (punkty -> strefa bezpieczeństwa 500 m)
   - emodnet:portlocations   główne porty (punkty -> strefa podejścia PORT_APPROACH_KM)
2. OpenStreetMap / OpenSeaMap (Overpass API), tagi seamark:type:
   - anchorage, anchor_berth             kotwicowiska (to jest główna pułapka)
   - fairway, recommended_track          tory wodne
   - separation_zone/lane/boundary/line, separation_roundabout   systemy rozgraniczenia ruchu (TSS)
   Linie są buforowane (LINE_BUFFER_M), punkty kotwicowisk też (ANCHOR_BERTH_M).
   Kompletność OpenSeaMap jest nierówna: każda pułapka ma pole source i quality.
3. Ręcznie (opcjonalnie): data/raw/traps/*.geojson z polem trap_type.

Wyjście
-------
    public/data/traps.geojson        poligony pułapek: id, trap_type, name, source, quality, license
    public/data/manifest_traps.json  źródła, liczby, daty

Użycie
------
    python scripts/fetch_traps.py            # cache w data/cache/traps/
    python scripts/fetch_traps.py --force    # pobierz od nowa
    python scripts/fetch_traps.py --offline
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

import geopandas as gpd
import pandas as pd
import requests
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_seabed_data import (  # noqa: E402
    BALTIC_BBOX, EMODNET_HA_WFS, EMODNET_LICENSE, OSM_LICENSE, OVERPASS_URLS, ROOT, USER_AGENT,
    fetch_wfs_layer, session,
)

CACHE = ROOT / "data" / "cache" / "traps"
RAW = ROOT / "data" / "raw" / "traps"
PUBLIC = ROOT / "public" / "data"

PLATFORM_SAFETY_M = 500      # strefa bezpieczeństwa instalacji offshore (UNCLOS art. 60: do 500 m)
PORT_APPROACH_KM = 5.0       # promień strefy podejścia do portu (założenie, do kalibracji)
LINE_BUFFER_M = 500          # pół szerokości korytarza dla torów zapisanych jako linie (założenie)
ANCHOR_BERTH_M = 300         # promień pojedynczego miejsca kotwiczenia zapisanego jako punkt
METRIC_CRS = 3035            # ETRS89-LAEA, do buforów w metrach
# Farmy planowane/zatwierdzone nie mają jeszcze ruchu serwisowego: nie są pułapką.
WIND_FARM_ACTIVE = {"Production", "Construction"}
# Tory wodne (tysiące krótkich odcinków w archipelagach) łączymy w jedną geometrię.
DISSOLVE_TYPES = {"fairway"}
SIMPLIFY_M = 50

EMODNET_TRAPS = [
    # typeName, trap_type, opis
    ("emodnet:windfarmspoly", "wind_farm", "EMODnet HA: Wind Farms (Polygons)"),
    ("emodnet:platforms", "platform", "EMODnet HA: Offshore Installations"),
    ("emodnet:portlocations", "port_approach", "EMODnet HA: Main Ports"),
]

SEAMARK_TYPES = {
    "anchorage": "anchorage",
    "anchor_berth": "anchorage",
    "fairway": "fairway",
    "recommended_track": "fairway",
    "separation_zone": "tss",
    "separation_lane": "tss",
    "separation_boundary": "tss",
    "separation_line": "tss",
    "separation_roundabout": "tss",
}
OSM_SOURCE = "OpenSeaMap / OpenStreetMap (seamark:type)"

NAME_KEYS = ["seamark:name", "name", "name:en", "seamark:anchorage:name", "NAME", "name_", "nimi"]


def log(msg: str) -> None:
    print(f"[traps] {msg}", flush=True)


# ──────────────────────────────────────────────────────────────────────────
def overpass(query: str, cache_file: Path, force: bool, offline: bool) -> dict | None:
    if cache_file.exists() and not force:
        return json.loads(cache_file.read_text())
    if offline:
        log(f"  offline: brak cache {cache_file.name}")
        return None
    headers = {"User-Agent": USER_AGENT}
    wait = 20
    for attempt in range(8):
        url = OVERPASS_URLS[attempt % len(OVERPASS_URLS)]
        try:
            r = requests.post(url, data={"data": query}, headers=headers, timeout=300)
            if r.ok and r.text.lstrip().startswith("{"):
                js = r.json()
                if "remark" in js and "runtime error" in js["remark"]:
                    log(f"  ! Overpass: {js['remark'][:200]}")
                else:
                    cache_file.write_text(json.dumps(js))
                    return js
            else:
                log(f"  ! Overpass {url}: HTTP {r.status_code} (serwer zajęty)")
        except requests.RequestException as e:
            log(f"  ! Overpass {url}: {e}")
        log(f"  ponawiam za {wait} s")
        time.sleep(wait)
        wait = min(wait * 2, 300)
    return None


def osm_geometry(el: dict):
    """Overpass 'out geom' -> shapely. Zamknięte drogi = poligony, relacje = suma poligonów z ról outer."""
    t = el["type"]
    if t == "node":
        return Point(el["lon"], el["lat"])
    if t == "way":
        pts = [(p["lon"], p["lat"]) for p in el.get("geometry") or []]
        if len(pts) < 2:
            return None
        if len(pts) >= 4 and pts[0] == pts[-1]:
            return Polygon(pts)
        return LineString(pts)
    if t == "relation":
        from shapely.ops import linemerge, polygonize

        outers = []
        for m in el.get("members", []):
            g = m.get("geometry")
            if m.get("type") == "way" and g and m.get("role") in ("outer", ""):
                outers.append(LineString([(p["lon"], p["lat"]) for p in g]))
        if not outers:
            return None
        polys = list(polygonize(linemerge(outers)))
        return unary_union(polys) if polys else linemerge(outers)
    return None


def fetch_seamarks(force: bool, offline: bool) -> tuple[gpd.GeoDataFrame, dict]:
    lon0, lat0, lon1, lat1 = BALTIC_BBOX
    rx = "|".join(SEAMARK_TYPES)
    q = (f'[out:json][timeout:240];nwr["seamark:type"~"^({rx})$"]({lat0},{lon0},{lat1},{lon1});'
         f'out tags geom;')
    js = overpass(q, CACHE / "osm_seamarks.json", force, offline)
    src = {"source": OSM_SOURCE, "method": "Overpass API", "license": OSM_LICENSE,
           "seamark_types": list(SEAMARK_TYPES)}
    if js is None:
        return gpd.GeoDataFrame(geometry=[], crs=4326), {**src, "status": "failed"}
    rows = []
    for el in js.get("elements", []):
        tags = el.get("tags", {})
        g = osm_geometry(el)
        if g is None or g.is_empty:
            continue
        st = tags.get("seamark:type")
        rows.append({
            "trap_type": SEAMARK_TYPES.get(st, "other"),
            "subtype": st,
            "name": next((tags[k] for k in NAME_KEYS if tags.get(k)), None),
            "source": OSM_SOURCE,
            "source_id": f"osm:{el['type']}/{el['id']}",
            "license": OSM_LICENSE,
            "quality": "community",
            "geometry": g,
        })
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=4326)
    return gdf, {**src, "status": "ok", "n_raw": len(gdf)}


def fetch_emodnet(force: bool, offline: bool) -> tuple[list[gpd.GeoDataFrame], list[dict]]:
    sess = session()
    parts, sources = [], []
    clip = box(*BALTIC_BBOX)
    for type_name, trap_type, label in EMODNET_TRAPS:
        log(f"EMODnet WFS: {type_name}")
        raw = fetch_wfs_layer(sess, type_name, CACHE / (type_name.replace(":", "_") + ".geojson"), force, offline)
        src = {"source": label, "method": "WFS (API)", "url": EMODNET_HA_WFS, "layer": type_name,
               "license": EMODNET_LICENSE}
        if raw is None or raw.empty:
            sources.append({**src, "status": "failed"})
            continue
        raw = raw.set_crs(4326, allow_override=True)
        raw = raw[raw.intersects(clip)].copy()
        name = None
        for c in ["name", "NAME", "Name", "PORT_NAME", "portname", "port_name", "title"]:
            if c in raw.columns:
                name = raw[c]
                break
        g = gpd.GeoDataFrame({
            "trap_type": trap_type,
            "subtype": type_name.split(":")[1],
            "name": name.values if name is not None else None,
            "source": label,
            "source_id": [f"{type_name}/{i}" for i in raw.index],
            "license": EMODNET_LICENSE,
            "quality": "reported",
            "status_raw": raw["status"].values if "status" in raw.columns else None,
        }, geometry=raw.geometry.values, crs=4326)
        parts.append(g)
        sources.append({**src, "status": "ok", "n_raw": len(g)})
    return parts, sources


def read_manual() -> tuple[list[gpd.GeoDataFrame], list[dict]]:
    parts, sources = [], []
    for f in sorted(RAW.glob("*.geojson")) if RAW.exists() else []:
        g = gpd.read_file(f).to_crs(4326)
        if "trap_type" not in g.columns:
            log(f"  ! {f.name}: brak kolumny trap_type, pomijam")
            continue
        g["source"] = f"Manual ({f.name})"
        g["source_id"] = [f"manual:{f.stem}/{i}" for i in range(len(g))]
        g["license"] = g.get("license", "own work")
        g["quality"] = "manual"
        parts.append(g)
        sources.append({"source": "Manual", "file": str(f.relative_to(ROOT)), "n_raw": len(g), "status": "ok"})
    return parts, sources


def to_polygons(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Punkty i linie -> poligony z buforem zależnym od typu (bufory liczone w metrach)."""
    m = gdf.to_crs(METRIC_CRS)

    def buf(row):
        g = row.geometry
        if g.geom_type in ("Polygon", "MultiPolygon"):
            return g
        if row.trap_type == "platform":
            return g.buffer(PLATFORM_SAFETY_M)
        if row.trap_type == "port_approach":
            return g.buffer(PORT_APPROACH_KM * 1000)
        if row.trap_type == "anchorage":
            return g.buffer(ANCHOR_BERTH_M if g.geom_type == "Point" else LINE_BUFFER_M)
        return g.buffer(LINE_BUFFER_M)

    m["buffered"] = m.geom_type.isin(["Point", "MultiPoint", "LineString", "MultiLineString"])
    m["geometry"] = m.apply(buf, axis=1)
    m["area_km2"] = (m.geometry.area / 1e6).round(3)
    return m.to_crs(4326)


def dissolve(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Typy z DISSOLVE_TYPES: suma geometrii per (typ, źródło), rozbita na spójne poligony."""
    keep = gdf[~gdf.trap_type.isin(DISSOLVE_TYPES)]
    out = [keep]
    for (tt, src), grp in gdf[gdf.trap_type.isin(DISSOLVE_TYPES)].groupby(["trap_type", "source"]):
        m = grp.to_crs(METRIC_CRS)
        u = unary_union(m.geometry.values).simplify(SIMPLIFY_M)
        parts = gpd.GeoDataFrame(geometry=[u], crs=METRIC_CRS).explode(index_parts=False)
        parts = parts[parts.geometry.area > 1e4]
        parts["trap_type"], parts["source"] = tt, src
        parts["subtype"] = "+".join(sorted(grp.subtype.dropna().unique()))
        parts["quality"], parts["license"] = grp["quality"].iloc[0], grp["license"].iloc[0]
        parts["source_id"] = f"dissolved:{len(grp)}"
        parts["buffered"] = True
        parts["area_km2"] = (parts.geometry.area / 1e6).round(3)
        log(f"Scalono {tt}: {len(grp)} -> {len(parts)} poligonów")
        out.append(parts.to_crs(4326))
    return gpd.GeoDataFrame(pd.concat(out, ignore_index=True), crs=4326)


# ──────────────────────────────────────────────────────────────────────────
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args(argv)
    CACHE.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)

    parts, sources = fetch_emodnet(a.force, a.offline)
    log("OpenSeaMap (Overpass): kotwicowiska, tory wodne, TSS")
    osm, osm_src = fetch_seamarks(a.force, a.offline)
    parts.append(osm)
    sources.append(osm_src)
    man, man_src = read_manual()
    parts += man
    sources += man_src

    parts = [p for p in parts if not p.empty]
    if not parts:
        log("Brak jakichkolwiek pułapek.")
        return 1
    allg = gpd.GeoDataFrame(pd.concat(parts, ignore_index=True), crs=4326)
    allg = allg[allg.geometry.notna() & ~allg.geometry.is_empty]
    wf = allg["trap_type"] == "wind_farm"
    n_wf = int(wf.sum())
    allg = allg[~wf | allg["status_raw"].isin(WIND_FARM_ACTIVE)]
    log(f"Farmy wiatrowe: {int((allg.trap_type == 'wind_farm').sum())} z {n_wf} (tylko {sorted(WIND_FARM_ACTIVE)})")
    allg = to_polygons(allg)
    allg = dissolve(allg)
    allg = allg[allg.intersects(box(*BALTIC_BBOX))]
    allg.insert(0, "id", [f"tr_{i:05d}" for i in range(len(allg))])
    cols = ["id", "trap_type", "subtype", "name", "source", "source_id", "quality", "license",
            "buffered", "area_km2", "status_raw", "geometry"]
    allg = allg[[c for c in cols if c in allg.columns]]
    allg["geometry"] = allg.geometry.simplify(1e-4, preserve_topology=True)

    out = PUBLIC / "traps.geojson"
    js = json.loads(allg.to_json(drop_id=True))
    out.write_text(json.dumps(js, ensure_ascii=False, separators=(",", ":")))

    summary = allg.groupby(["trap_type", "source"]).agg(n=("id", "size"), km2=("area_km2", "sum")).reset_index()
    log(f"Zapisano {out.relative_to(ROOT)}: {len(allg)} pułapek")
    for r in summary.itertuples():
        log(f"  {r.trap_type:14s} {r.n:5d}  {r.km2:10.1f} km²  {r.source}")

    manifest = {
        "generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "script": "scripts/fetch_traps.py",
        "file": str(out.relative_to(ROOT)),
        "n": int(len(allg)),
        "assumptions": {"platform_safety_m": PLATFORM_SAFETY_M, "port_approach_km": PORT_APPROACH_KM,
                        "line_buffer_m": LINE_BUFFER_M, "anchor_berth_m": ANCHOR_BERTH_M},
        "by_type": summary.to_dict(orient="records"),
        "sources": sources,
        "notes": [
            "Anchorages and fairways come from OpenSeaMap: completeness depends on the community; add missing ones in data/raw/traps/.",
            "Fishing vessels are not polygons here: they are recognised by AIS ship type (category 'accidental_risk').",
        ],
    }
    (PUBLIC / "manifest_traps.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
