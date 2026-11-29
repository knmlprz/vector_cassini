#!/usr/bin/env python3
"""
Faza 1: wybór scen Sentinel-1 (maks. 10) -> config/sar_scenes.json.

Benchmarki: przelot najbliższy zdarzeniu, w którym pozycja statku z odtworzonej trasy leży w obrysie sceny
w chwili zdjęcia albo najwyżej max_offset_h od niej. Brak takiego przelotu = benchmark zostaje ais_only.
Demo: per obszar demo kilka przelotów (pokrycie AOI >= 5%, z każdego przelotu klatka najlepiej pokrywająca wycinek):
  1. przeloty z AIS w chwili zdjęcia, najpierw z okna snapshotu („snapshot”), potem z ciągłego nagrania
     rejestratora poza snapshotem („recording”, data/ais/raw); najwyżej MAX_DEMO_PASSES_WITH_AIS;
  2. najwyżej jeden przelot bez AIS (tylko detekcja), najbliższy snapshotowi, do MAX_DEMO_OFFSET_H.
Przeloty, które są już w katalogu CDSE, a jeszcze nie w Planetary Computer (opóźnienie rzędu godzin),
trafiają do windows[].pending: wystarczy ponownie uruchomić skrypt.

Katalog: Planetary Computer STAC (te same produkty co CDSE). Wymaga sieci (bez konta). Użycie:
    python3 -P scripts/sar/select_scenes.py
"""
from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from shapely.geometry import Point, box, mapping, shape

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sar.common import CONFIG_DET, CONFIG_SCENES, ROOT, load_json, log, stac_search, write_json  # noqa: E402
from sar.tracks import benchmark_positions, parse_utc, recording_covers, recording_hours, snapshot_span  # noqa: E402

MAX_SCENES = 10
MAX_OFFSET_H = 6.0
MIN_DEMO_COVER = 0.05
# ręcznie wybrane wycinki demo (zamiast środka części wspólnej obrysu i AOI) z uzasadnieniem
DEMO_SUBSET = {
    "demo_gulf_gdansk": ([18.3, 54.35, 19.05, 54.85],
                         "Subset on the Gdansk/Gdynia anchorages and port approaches: dense, partly anchored traffic "
                         "and a long coastline, a stress test for coastal clutter."),
}
MIN_SUBSET_COVER = 0.5  # ręczny wycinek tylko, gdy klatka pokrywa co najmniej połowę; inaczej wycinek automatyczny
MAX_DEMO_PASSES_WITH_AIS = 3
MAX_DEMO_OFFSET_H = 24.0  # scena bez AIS: tylko detekcja (test clutteru), najwyżej tyle od nagrania snapshotu
# przelot w oknie snapshotu: także sąsiednie klatki (ta sama chwila AIS, reszta wycinka/AOI);
# klatka sąsiednia dzieli wycinek z główną, jeśli pokrywa z niego co najmniej tyle
MIN_SIBLING_SUBSET_COVER = 0.05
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


def pass_key(item_id: str) -> str:
    """Przelot = platforma + identyfikator datatake (ostatnie pole nazwy produktu); klatki przelotu mają ten sam."""
    parts = item_id.split("_")
    return f"{parts[0]}_{parts[-1]}"


def ais_coverage(t: float, span: tuple[float, float], extra_s: float, rec_hours: set[int], half_s: float) -> str:
    if span[0] - extra_s <= t <= span[1] + extra_s:
        return "snapshot"
    if recording_covers(t, half_s, rec_hours):
        return "recording"
    return "none"


def demo_scene(win: dict, c: dict, max_km: float, primary: dict | None = None) -> dict | None:
    """primary = scena z główną klatką tego samego przelotu (c to klatka sąsiednia). None = klatka bez morza w AOI."""
    aoi = box(*win["aoi"])
    sub = DEMO_SUBSET.get(win["id"])
    shared = primary is not None and c["_fp"].intersection(box(*primary["subset_bbox"])).area >= (
        MIN_SIBLING_SUBSET_COVER * box(*primary["subset_bbox"]).area)
    if shared:
        b = primary["subset_bbox"]
        sub_note = (f"Adjacent frame of the same pass as {primary['id']}: same subset, the part already covered by "
                    "that frame is masked so each echo is counted once.")
    elif sub and (c["subset_cover"] or 0) >= MIN_SUBSET_COVER:
        b, sub_note = sub[0], sub[1] + f" The frame covers {c['subset_cover']:.0%} of the subset."
    else:
        # środek wycinka na części morskiej (ląd i tak jest maskowany)
        inter = c["_fp"].intersection(aoi).difference(_land(win["aoi"]))
        if inter.is_empty:
            return None
        ctr = inter.representative_point()
        b = cap_bbox(list(inter.bounds), max_km, (ctr.y, ctr.x))
        sub_note = f"Subset capped at {max_km:.0f} km around the footprint/AOI overlap (sea part)."
    cov, h = c["ais_coverage"], c["hours_from_ais_window"]
    if cov == "snapshot":
        head = "Demo area pass inside the AIS snapshot recording"
        tail = " Echoes are matched to the snapshot AIS at acquisition time; matches set the vessel evidence tier."
    elif cov == "recording":
        head = f"Demo area pass {h:.1f} h outside the AIS snapshot, inside the continuous AIS recording"
        tail = (" Echoes are matched to the recorded AIS at acquisition time (scene report and dark-vessel cards). "
                "Vessel evidence tiers in the snapshot are not changed: the scene shows a different moment.")
    else:
        head = f"Demo area pass {h:.1f} h outside the AIS snapshot, with no AIS recorded at acquisition time"
        tail = (" Detection-only scene (coastal clutter test): echoes cannot be matched, "
                "and no vessel can be called dark from it.")
    out = {
        "id": f"{win['id']}_{c['item_id'][17:32]}",
        "item_id": c["item_id"], "window_id": win["id"], "kind": "demo", "t_utc": c["t_utc"],
        "ais_coverage": cov, "subset_bbox": b, "reference": None,
        "reason": f"{head}, AOI cover {c['aoi_cover']:.0%}. {sub_note}{tail}",
    }
    if primary is not None:
        # obrys klatki głównej: detect_ships.py maskuje go w klatce sąsiedniej (każde echo raz)
        out["primary_scene_id"] = primary["id"]
        out["exclude_footprints"] = [mapping(primary["_fp"])]
    return out


def demo_choice(win: dict, items: list[dict], span: tuple[float, float], max_km: float,
                extra_s: float, rec_hours: set[int], half_s: float) -> tuple[list[dict], list[dict]]:
    aoi = box(*win["aoi"])
    sub = box(*DEMO_SUBSET[win["id"]][0]) if win["id"] in DEMO_SUBSET else None
    considered = []
    for it in items:
        t = item_time(it)
        fp = shape(it["geometry"])
        h = 0.0 if span[0] <= t <= span[1] else min(abs(t - span[0]), abs(t - span[1])) / 3600
        considered.append({
            "item_id": it["id"], "t_utc": iso(t), "aoi_cover": round(fp.intersection(aoi).area / aoi.area, 3),
            "subset_cover": round(fp.intersection(sub).area / sub.area, 3) if sub is not None else None,
            "hours_from_ais_window": round(h, 1), "ais_coverage": ais_coverage(t, span, extra_s, rec_hours, half_s),
            "_fp": fp,
        })
    # z każdego przelotu jedna klatka: najlepsze pokrycie wycinka, potem AOI
    best: dict[str, dict] = {}
    for c in considered:
        if c["aoi_cover"] < MIN_DEMO_COVER:
            continue
        k = pass_key(c["item_id"])
        if k not in best or ((c["subset_cover"] or 0), c["aoi_cover"]) > ((best[k]["subset_cover"] or 0), best[k]["aoi_cover"]):
            best[k] = c
    passes = list(best.values())
    with_ais = sorted((c for c in passes if c["ais_coverage"] != "none"),
                      key=lambda c: (c["ais_coverage"] != "snapshot", c["hours_from_ais_window"]))[:MAX_DEMO_PASSES_WITH_AIS]
    det_only = sorted((c for c in passes if c["ais_coverage"] == "none" and c["hours_from_ais_window"] <= MAX_DEMO_OFFSET_H),
                      key=lambda c: (c["hours_from_ais_window"], -c["aoi_cover"]))[:1]
    chosen = []
    for c in with_ais + det_only:
        main_sc = demo_scene(win, c, max_km)
        if main_sc is None:
            continue
        chosen.append(main_sc)
        if c["ais_coverage"] != "snapshot":
            continue
        k = pass_key(c["item_id"])
        main_sc["_fp"] = c["_fp"]
        for o in considered:
            if o is not c and pass_key(o["item_id"]) == k and o["aoi_cover"] >= MIN_DEMO_COVER:
                sib = demo_scene(win, o, max_km, primary=main_sc)
                if sib is not None:
                    chosen.append(sib)
                else:
                    log(f"{win['id']}: {o['item_id'][17:32]} (same pass) has no sea inside the AOI; skipped")
        main_sc.pop("_fp")
    for c in considered:
        c.pop("_fp")
    return chosen, considered


def cdse_pending(win: dict, pc_ids: set[str], span: tuple[float, float], extra_s: float,
                 rec_hours: set[int], half_s: float) -> list[dict] | None:
    """Przeloty z AIS w chwili zdjęcia, które CDSE już ma, a Planetary Computer jeszcze nie. None = katalog niedostępny."""
    try:
        from sentinel1_search import search
        from shapely import wkt

        products = search(win)
    except Exception as e:  # noqa: BLE001 (sieć: brak katalogu nie blokuje wyboru)
        log(f"{win['id']}: CDSE catalogue not checked ({e.__class__.__name__})")
        return None
    aoi = box(*win["aoi"])
    out, seen = [], set()
    for p in products:
        name = p["Name"]
        if "_COG" in name or "_IW_GRDH_1SDV_" not in name:
            continue
        item_id = name.rsplit("_", 1)[0]  # bez sumy kontrolnej i .SAFE = id w Planetary Computer
        if item_id in pc_ids or item_id in seen:
            continue
        fp = wkt.loads(p["Footprint"].split(";", 1)[1].rstrip("'"))
        cover = fp.intersection(aoi).area / aoi.area
        t = parse_utc(p["ContentDate"]["Start"])
        cov = ais_coverage(t, span, extra_s, rec_hours, half_s)
        if cover < MIN_DEMO_COVER or cov == "none":
            continue
        seen.add(item_id)
        out.append({"item_id": item_id, "t_utc": iso(t), "aoi_cover": round(cover, 3), "ais_coverage": cov})
    return out


def main() -> int:
    windows = load_json(ROOT / "config" / "windows.json")["windows"]
    det_cfg = load_json(CONFIG_DET)
    max_km = det_cfg["read"]["max_subset_km"]
    extra_s = det_cfg["match"]["max_extrapolation_s"]
    half_s = det_cfg["match"]["recording_half_window_s"]
    span = snapshot_span()
    rec_hours = recording_hours()
    log(f"AIS recording: {len(rec_hours)} closed hour files in data/ais/raw")
    scenes, windows_out = [], []
    for w in windows:
        items = [it for it in stac_search(w["aoi"], w["start_utc"], w["end_utc"])
                 if "_IW_GRDH_" in it["id"] and "1SDV" in it["id"]]
        items.sort(key=item_time)
        log(f"{w['id']}: {len(items)} IW GRDH scenes in the catalogue")
        pending = None
        if w["kind"] == "benchmark":
            one, considered = benchmark_choice(w, items, max_km)
            chosen = [one] if one else []
            note = None if chosen else (
                f"No pass within +/-{MAX_OFFSET_H:.0f} h of the reconstructed vessel position "
                "(the reconstructed track only covers the hours around the event). Benchmark keeps evidence tier ais_only."
            )
        else:
            chosen, considered = demo_choice(w, items, span, max_km, extra_s, rec_hours, half_s)
            pending = cdse_pending(w, {it["id"] for it in items}, span, extra_s, rec_hours, half_s)
            note = None if chosen else (
                "No pass covers the demo AOI with recorded AIS at acquisition time, "
                f"or within {MAX_DEMO_OFFSET_H:.0f} h of the AIS snapshot recording."
            )
            if pending:
                log(f"{w['id']}: {len(pending)} pass(es) with AIS coverage in CDSE, not yet on Planetary Computer: "
                    + ", ".join(p["item_id"][17:32] for p in pending))
        scenes += chosen
        win_out = {"window_id": w["id"], "kind": w["kind"], "selected": [c["id"] for c in chosen],
                   "note": note, "considered": considered}
        if pending is not None:
            win_out["pending"] = pending
            win_out["pending_note"] = ("Passes already in the CDSE catalogue but not yet on Planetary Computer "
                                       "(ingestion lag of hours). Re-run select_scenes.py to pick them up.")
        windows_out.append(win_out)
    # priorytet przy limicie: snapshot, benchmark, nagranie, tylko detekcja
    prio = {"snapshot": 0, "benchmark": 1, "recording": 2, "none": 3}
    scenes.sort(key=lambda s: prio[s.get("ais_coverage") or s["kind"]])
    dropped = scenes[MAX_SCENES:]
    scenes = scenes[:MAX_SCENES]
    for d in dropped:
        log(f"{d['id']}: dropped, over the {MAX_SCENES}-scene limit")
        for w in windows_out:
            if d["id"] in w["selected"]:
                w["selected"].remove(d["id"])
    doc = {
        "_comment": f"Sceny Sentinel-1 do detekcji ech (maks. {MAX_SCENES}). Generuje scripts/sar/select_scenes.py; "
                    "subset_bbox można poprawić ręcznie (zostanie nadpisany przy ponownym uruchomieniu).",
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "catalogue": "Microsoft Planetary Computer STAC, collection sentinel-1-grd (same product names as CDSE)",
        "max_scenes": MAX_SCENES,
        "max_offset_h": MAX_OFFSET_H,
        "max_demo_passes_with_ais": MAX_DEMO_PASSES_WITH_AIS,
        "ais_recording_hours": len(rec_hours),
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
