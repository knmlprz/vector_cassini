#!/usr/bin/env python3
"""
Faza 1: wybór scen Sentinel-1 (maks. 6) -> config/sar_scenes.json.

Benchmarki: przelot najbliższy zdarzeniu, w którym pozycja statku z odtworzonej trasy leży w obrysie sceny
w chwili zdjęcia albo najwyżej max_offset_h od niej. Brak takiego przelotu = benchmark zostaje ais_only.
Demo: per obszar demo przelot najbliższy w czasie oknu nagrania AIS snapshotu (z pokryciem AOI >= 5%).

Katalog: Planetary Computer STAC (te same produkty co CDSE; pliki sar_passes.json z CDSE do porównania).
Wymaga sieci (bez konta). Użycie:
    python3 -P scripts/sar/select_scenes.py
"""
from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from shapely.geometry import Point, box, shape

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sar.common import CONFIG_DET, CONFIG_SCENES, ROOT, load_json, log, stac_search, write_json  # noqa: E402
from sar.tracks import benchmark_positions, parse_utc, snapshot_span  # noqa: E402

MAX_SCENES = 6
MAX_OFFSET_H = 6.0
MIN_DEMO_COVER = 0.05
# ręcznie wybrane wycinki demo (zamiast środka części wspólnej obrysu i AOI) z uzasadnieniem
DEMO_SUBSET = {
    "demo_gulf_gdansk": ([18.3, 54.35, 19.05, 54.85],
                         "Subset on the Gdansk/Gdynia anchorages and port approaches: dense, partly anchored traffic "
                         "and a long coastline, a stress test for coastal clutter (the scene edge cuts the north-east corner)."),
}
MAX_DEMO_OFFSET_H = 12.0  # dalej od nagrania AIS scena nie mówi nic o stanie ze snapshotu
KM_PER_DEG_LAT = 111.2


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def item_time(it: dict) -> float:
    return parse_utc(it["properties"]["datetime"])


def bbox_around(lat: float, lon: float, half_km: float) -> list[float]:
    dlat = half_km / KM_PER_DEG_LAT
    dlon = half_km / (KM_PER_DEG_LAT * np.cos(np.radians(lat)))
    return [round(lon - dlon, 4), round(lat - dlat, 4), round(lon + dlon, 4), round(lat + dlat, 4)]


def cap_bbox(b, max_km: float, center: tuple[float, float]) -> list[float]:
    lat, lon = center
    c = bbox_around(lat, lon, max_km / 2)
    out = [max(b[0], c[0]), max(b[1], c[1]), min(b[2], c[2]), min(b[3], c[3])]
    return [round(x, 4) for x in out]


def benchmark_choice(win: dict, items: list[dict], max_km: float) -> tuple[dict | None, list[dict]]:
    ev = parse_utc(win["event_utc"])
    tracks = load_json(ROOT / "public" / "data" / "tracks" / "benchmarks.json")["vessels"].get(win["id"], [])
    t0, t1 = (tracks[0][0], tracks[-1][0]) if tracks else (np.inf, -np.inf)
    considered = []
    for it in items:
        t = item_time(it)
        fp = shape(it["geometry"])
        # najbliższa chwila z odtworzonej trasy
        tt = min(max(t, t0), t1)
        pos = next((p for p in benchmark_positions(tt) if p.vessel_id == win["id"]), None)
        off_h = abs(t - tt) / 3600
        inside = bool(pos and fp.contains(Point(pos.lon, pos.lat)))
        considered.append({
            "item_id": it["id"], "t_utc": iso(t), "hours_from_event": round((t - ev) / 3600, 1),
            "hours_from_track": round(off_h, 1), "vessel_in_footprint": inside,
            "_pos": pos, "_t": t,
        })
    ok = [c for c in considered if c["vessel_in_footprint"] and c["hours_from_track"] <= MAX_OFFSET_H]
    ok.sort(key=lambda c: abs(c["hours_from_event"]))
    chosen = None
    if ok:
        c = ok[0]
        pos = c["_pos"]
        half = min(max_km / 2, pos.uncertainty_m / 1000 + 8)
        chosen = {
            "id": f"{win['id']}_{c['item_id'][17:32]}",
            "item_id": c["item_id"], "window_id": win["id"], "kind": "benchmark", "t_utc": c["t_utc"],
            "subset_bbox": bbox_around(pos.lat, pos.lon, half),
            "reference": {"vessel_id": win["id"], "lat": round(pos.lat, 5), "lon": round(pos.lon, 5),
                          "uncertainty_m": pos.uncertainty_m, "ais_on": pos.ais_on, "source": "reconstructed"},
            "reason": (
                f"Closest pass to the event ({c['hours_from_event']:+.1f} h) with the reconstructed {win['label'].split(' / ')[0]} "
                f"position inside the footprint at acquisition time. Subset: reconstructed position +/- {half:.0f} km "
                f"(uncertainty radius {pos.uncertainty_m / 1000:.0f} km plus margin)."
                + ("" if pos.ais_on else " The vessel's AIS was off at this time (sourced AIS gap), so the position is not an AIS report.")
            ),
        }
    for c in considered:
        c.pop("_pos"); c.pop("_t")
    return chosen, considered


def _land(bbox: list[float]):
    from shapely.ops import unary_union

    from sar.common import clip_geoms

    feats = load_json(ROOT / "public" / "basemap" / "land.geojson")["features"]
    return unary_union([shape(g) for g in clip_geoms(feats, bbox)])


def demo_choice(win: dict, items: list[dict], span: tuple[float, float], max_km: float) -> tuple[dict | None, list[dict]]:
    aoi = box(*win["aoi"])
    considered = []
    for it in items:
        t = item_time(it)
        fp = shape(it["geometry"])
        cover = fp.intersection(aoi).area / aoi.area
        h = 0.0 if span[0] <= t <= span[1] else min(abs(t - span[0]), abs(t - span[1])) / 3600
        considered.append({"item_id": it["id"], "t_utc": iso(t), "aoi_cover": round(cover, 3),
                           "hours_from_ais_window": round(h, 1), "_fp": fp})
    ok = [c for c in considered if c["aoi_cover"] >= MIN_DEMO_COVER and c["hours_from_ais_window"] <= MAX_DEMO_OFFSET_H]
    ok.sort(key=lambda c: (c["hours_from_ais_window"], -c["aoi_cover"]))
    chosen = None
    if ok:
        c = ok[0]
        # środek wycinka na części morskiej (ląd i tak jest maskowany)
        inter = c["_fp"].intersection(aoi).difference(_land(win["aoi"]))
        ctr = inter.representative_point()
        b = cap_bbox(list(inter.bounds), max_km, (ctr.y, ctr.x))
        sub_note = f"Subset capped at {max_km:.0f} km around the footprint/AOI overlap."
        if win["id"] in DEMO_SUBSET:
            b, sub_note = DEMO_SUBSET[win["id"]]
        has_ais = c["hours_from_ais_window"] == 0.0
        chosen = {
            "id": f"{win['id']}_{c['item_id'][17:32]}",
            "item_id": c["item_id"], "window_id": win["id"], "kind": "demo", "t_utc": c["t_utc"],
            "subset_bbox": b, "reference": None,
            "reason": (
                f"Demo area pass closest to the AIS snapshot recording ({c['hours_from_ais_window']:.1f} h outside it), "
                f"AOI cover {c['aoi_cover']:.0%}. " + sub_note
                + ("" if has_ais else " No AIS is recorded at acquisition time, so this scene is detection-only: "
                   "echoes cannot be matched, and no vessel can be called dark from it.")
            ),
        }
    for c in considered:
        c.pop("_fp")
    return chosen, considered


def main() -> int:
    windows = load_json(ROOT / "config" / "windows.json")["windows"]
    max_km = load_json(CONFIG_DET)["read"]["max_subset_km"]
    span = snapshot_span()
    scenes, windows_out = [], []
    for w in windows:
        items = [it for it in stac_search(w["aoi"], w["start_utc"], w["end_utc"])
                 if "_IW_GRDH_" in it["id"] and "1SDV" in it["id"]]
        items.sort(key=item_time)
        log(f"{w['id']}: {len(items)} IW GRDH scenes in the catalogue")
        if w["kind"] == "benchmark":
            chosen, considered = benchmark_choice(w, items, max_km)
            note = None if chosen else (
                f"No pass within +/-{MAX_OFFSET_H:.0f} h of the reconstructed vessel position "
                "(the reconstructed track only covers the hours around the event). Benchmark keeps evidence tier ais_only."
            )
        else:
            chosen, considered = demo_choice(w, items, span, max_km)
            note = None if chosen else (
                f"No pass covers the demo AOI within {MAX_DEMO_OFFSET_H:.0f} h of the AIS snapshot recording."
            )
        if chosen:
            scenes.append(chosen)
        windows_out.append({"window_id": w["id"], "kind": w["kind"], "selected": chosen["id"] if chosen else None,
                            "note": note, "considered": considered})
    if len(scenes) > MAX_SCENES:
        scenes = scenes[:MAX_SCENES]
    doc = {
        "_comment": "Sceny Sentinel-1 do detekcji ech (maks. 6). Generuje scripts/sar/select_scenes.py; "
                    "subset_bbox można poprawić ręcznie (zostanie nadpisany przy ponownym uruchomieniu).",
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "catalogue": "Microsoft Planetary Computer STAC, collection sentinel-1-grd (same product names as CDSE)",
        "max_scenes": MAX_SCENES,
        "max_offset_h": MAX_OFFSET_H,
        "ais_snapshot_span_utc": [iso(span[0]), iso(span[1])],
        "scenes": scenes,
        "windows": windows_out,
    }
    write_json(CONFIG_SCENES, doc)
    for s in scenes:
        log(f"selected {s['id']} {s['t_utc']}: {s['reason']}")
    for w in windows_out:
        if w["note"]:
            log(f"{w['window_id']}: {w['note']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
