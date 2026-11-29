#!/usr/bin/env python3
"""
Faza 3: dopasowanie ech SAR do AIS i poziom dowodu (evidence_tier) w alerts_deck.json.

Wejście: data/derived/sar/<scena>.detections.json + .mask.npz (detect_ships.py), tracks/snapshot.json (nagrany AIS),
tracks/benchmarks.json (trasy odtworzone), cables.geojson (bufor obiektów), config/sar_detection.json.

Reguły (zarys sekcja 4.5; poziom dowodu NIGDY nie zmienia wyniku):
  - echo <-> AIS w tolerancji, 1:1, najbliższe pierwsze -> statek: sar_confirmed;
  - echo bez AIS w tolerancji, w buforze obiektu, przy pokryciu AIS w chwili zdjęcia -> karta dark_vessel;
    bez nagranego AIS w chwili zdjęcia echo zostaje „unmatched_no_ais” i NIC nie oskarża;
  - statek AIS w obserwowanym obszarze bez echa -> tylko raport (mała jednostka, clutter), nigdy oskarżenie;
  - echo + statek AIS bez echa w odległości tolerancja..integrity_max_offset_m o zgodnej długości
    -> kandydat position_integrity_anomaly z flagą review_required;
  - trasa odtworzona z niepewnością >= tolerancji nie daje sar_confirmed: echa w jej promieniu
    to tylko kandydaci (benchmark zostaje ais_only);
  - scena poza snapshotem, ale w ciągłym nagraniu AIS (ais_coverage = "recording"): pozycje z surowych plików
    data/ais/raw; dopasowania i karty dark_vessel trafiają do raportu sceny, ale NIE zmieniają evidence_tier
    statków w snapshocie (inna chwila). Przy luce w nagraniu wokół chwili zdjęcia scena jest tylko detekcją.

Kolejność w pipeline: run_scoring.py / benchmark_cards.py -> detect_ships.py -> match_ais.py -> build_manifest.py
(scoring nadpisuje evidence_tier na ais_only, więc dopasowanie trzeba wtedy powtórzyć).
    python3 -P scripts/sar/match_ais.py
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sar.common import CONFIG_DET, CONFIG_SCENES, DERIVED, LICENSE, PUBLIC, ROOT, SOURCE, Poly2Geo, load_json, log  # noqa: E402
from sar.matching import Det, Ves, match  # noqa: E402
from sar.tracks import (  # noqa: E402
    benchmark_positions, parse_utc, recording_positions, recording_rows, reports_in_bbox, snapshot_positions,
    snapshot_span,
)

DECK = PUBLIC / "alerts_deck.json"
OUT = PUBLIC / "sar_detections.json"
TIER_TO_WIRE = {"sar_confirmed": "RADAR_CONFIRMED"}  # integralność pozycji: bez zmiany etykiety UI (wymaga weryfikacji)


def asset_context():
    from scoring.context import Context

    cables = load_json(PUBLIC / "cables.geojson")
    names = {}
    ap = PUBLIC / "assets.json"
    if ap.exists():
        names = {x["id"]: x["name"] for x in load_json(ap)["assets"]}
    assets = [((f["properties"].get("asset_id") or f["properties"]["id"]),
               names.get(f["properties"].get("asset_id")) or f["properties"].get("name"), f["geometry"])
              for f in cables["features"]]
    return Context(assets, [])


class Observed:
    """Czy punkt (lon, lat) leży w obserwowanej (niezamaskowanej) części wycinka."""

    def __init__(self, det_doc: dict, npz_path: Path):
        self.geo = Poly2Geo.from_dict(det_doc["geo"])
        w = det_doc["window_full_px"]
        self.r0, self.c0, self.dec = w["row0"], w["col0"], w["decimation"]
        m = np.load(npz_path)
        self.valid, self.land, self.struct = m["valid"], m["land"], m["struct"]

    def state(self, lon: float, lat: float) -> str:
        r, c = self.geo.rowcol(np.array([lon]), np.array([lat]))
        i = int((r[0] - self.r0) // self.dec); j = int((c[0] - self.c0) // self.dec)
        h, w = self.valid.shape
        if not (0 <= i < h and 0 <= j < w):
            return "outside"
        if self.valid[i, j]:
            return "observed"
        if self.land[i, j]:
            return "masked_coast"
        if self.struct[i, j]:
            return "masked_structure"
        return "outside"


def process_scene(scene: dict, mcfg: dict, deck_lengths: dict, ctx, span) -> dict:
    det_doc = load_json(DERIVED / f"{scene['id']}.detections.json")
    obs = Observed(det_doc, DERIVED / f"{scene['id']}.mask.npz")
    t = parse_utc(det_doc["t_utc"])
    tol = mcfg["tolerance_m"]
    in_snapshot = span[0] - mcfg["max_extrapolation_s"] <= t <= span[1] + mcfg["max_extrapolation_s"]
    source = "snapshot" if in_snapshot else ("recording" if scene.get("ais_coverage") == "recording" else "none")
    rec_cov = None
    half = mcfg["recording_half_window_s"]
    reception = None
    if source == "snapshot":
        ais = snapshot_positions(t, mcfg, deck_lengths)
        reception = reports_in_bbox(load_json(PUBLIC / "tracks" / "snapshot.json")["vessels"], det_doc["subset_bbox"], t, half)
    elif source == "recording":
        rows, rec_len, rec_cov = recording_rows(t, half, mcfg["recording_gap_s"])
        if rec_cov["complete"]:
            ais = recording_positions(t, mcfg, rows, rec_len | {k: v for k, v in deck_lengths.items() if v})
            reception = reports_in_bbox(rows, det_doc["subset_bbox"], t, half)
        else:
            log(f"{scene['id']}: AIS recording incomplete around acquisition time "
                f"({rec_cov['messages']} messages, max gap {rec_cov['max_gap_s']} s): detection-only")
            source, ais = "none", []
    else:
        ais = []
    # ciągły strumień nie znaczy, że odbiorniki widzą ten wycinek: bez raportów w wycinku = brak odbioru, nie „ciemne” statki
    no_reception = source != "none" and reception == 0
    if no_reception:
        log(f"{scene['id']}: no AIS report inside the subset within +/-{half / 60:.0f} min: no receiver coverage, detection-only")
    ais_coverage = source != "none" and not no_reception
    bench = benchmark_positions(t)

    vessels_obs = []
    not_observable = []
    for v in ais + bench:
        st = obs.state(v.lon, v.lat)
        if st == "observed" or (v.source == "reconstructed" and st != "outside"):
            vessels_obs.append(v)
        elif st != "outside":
            not_observable.append({"vessel_id": v.vessel_id, "state": st})

    dets = det_doc["detections"]
    D = [Det(d["id"], d["lat"], d["lon"], d.get("length_m_rough")) for d in dets]
    V = [Ves(v.vessel_id, v.lat, v.lon, v.uncertainty_m, v.length_m) for v in vessels_obs]
    res = match(D, V, tol, mcfg["integrity_max_offset_m"], tuple(mcfg["integrity_length_ratio"]))
    if not mcfg.get("reconstructed_requires_uncertainty_below_tolerance", True):
        raise SystemExit("reconstructed_requires_uncertainty_below_tolerance=false is not supported")

    # najbliższy obiekt dna dla każdego echa
    if dets:
        pc = ctx.points(np.array([d["lat"] for d in dets]), np.array([d["lon"] for d in dets]))
        near = [(pc.asset_id[i], float(pc.asset_dist_m[i])) for i in range(len(dets))]
    else:
        near = []
    by_det = {d["id"]: i for i, d in enumerate(dets)}
    vmap = {v.vessel_id: v for v in vessels_obs}

    out_dets = []
    for d in dets:
        aid, adist = near[by_det[d["id"]]]
        out_dets.append({k: d[k] for k in ("id", "lat", "lon", "peak_db", "area_px", "length_m_rough", "length_flag")}
                        | {"nearest_asset": {"asset_id": aid, "distance_m": round(adist)} if aid else None,
                           "result": None, "vessel_id": None, "offset_m": None})
    od = {d["id"]: d for d in out_dets}
    tiers: dict[str, dict] = {}
    for det_id, vid, off in res.matched:
        od[det_id].update(result="matched", vessel_id=vid, offset_m=round(off))
        tiers[vid] = {"evidence_tier": "sar_confirmed", "det_id": det_id, "offset_m": round(off), "review_required": False}
    for det_id, vid, off in res.integrity:
        od[det_id].update(result="position_integrity_candidate", vessel_id=vid, offset_m=round(off))
        tiers[vid] = {"evidence_tier": "position_integrity_anomaly", "det_id": det_id, "offset_m": round(off),
                      "review_required": True}
    dark_cards = []
    for det_id in res.unmatched_dets:
        d = od[det_id]
        near_asset = d["nearest_asset"] and d["nearest_asset"]["distance_m"] <= mcfg["near_asset_m"]
        if not ais_coverage:
            d["result"] = "unmatched_no_ais"
            continue
        d["result"] = "unmatched_near_asset" if near_asset else "unmatched"
        if near_asset:
            dark_cards.append({
                "id": f"dark-{det_id}", "evidence_tier": "dark_vessel", "scene_id": scene["id"], "t_utc": det_doc["t_utc"],
                "lat": d["lat"], "lon": d["lon"], "asset_id": d["nearest_asset"]["asset_id"],
                "asset_distance_m": d["nearest_asset"]["distance_m"], "length_m_rough": d["length_m_rough"],
                "note": "SAR echo with no AIS position within the matching tolerance near a seabed asset. "
                        "Could also be a vessel without AIS obligation, a fixed object missing from the masks, or clutter: verify.",
            })
    uncertain = {}
    for det_id, vid, dist in res.uncertain:
        if od[det_id]["result"] in (None, "unmatched_no_ais", "unmatched"):
            od[det_id]["result"] = od[det_id]["result"] or "unmatched"
        uncertain.setdefault(vid, []).append({"det_id": det_id, "distance_m": round(dist),
                                             "length_m_rough": od[det_id]["length_m_rough"]})

    ais_wo = [{"vessel_id": vid, "lat": round(vmap[vid].lat, 5), "lon": round(vmap[vid].lon, 5),
               "length_m": vmap[vid].length_m,
               "note": "AIS position in the observed area with no echo: small craft, weak return or clutter threshold. Not an accusation."}
              for vid in res.unmatched_vessels if vmap[vid].source == "ais"]

    bench_checks = []
    for v in bench:
        if v.vessel_id not in vmap:
            continue
        cands = uncertain.get(v.vessel_id, [])
        bench_checks.append({
            "vessel_id": v.vessel_id, "position": {"lat": round(v.lat, 5), "lon": round(v.lon, 5)},
            "position_source": "reconstructed", "ais_on": v.ais_on, "uncertainty_m": v.uncertainty_m,
            "result": "inconclusive",
            "evidence_tier": tiers.get(v.vessel_id, {}).get("evidence_tier", "ais_only"),
            "echoes_within_uncertainty": len(cands),
            "echoes_within_uncertainty_list": sorted(cands, key=lambda c: c["distance_m"]),
            "note": (
                f"The reconstructed position has a {v.uncertainty_m / 1000:.0f} km uncertainty radius, far above the "
                f"{tol:.0f} m matching tolerance, and no AIS archive for other vessels exists for this time. "
                f"{len(cands)} echo(es) lie within the radius; none can be attributed to this vessel, and none can be called dark. "
                "Evidence tier stays ais_only."
                + ("" if v.ais_on else " The vessel's AIS was off at acquisition time (sourced gap).")
            ),
        })

    counts = {
        "detections": len(dets),
        "matched": len(res.matched),
        "position_integrity_candidates": len(res.integrity),
        "unmatched": sum(1 for d in out_dets if d["result"] in ("unmatched", "unmatched_near_asset")),
        "unmatched_near_asset": sum(1 for d in out_dets if d["result"] == "unmatched_near_asset"),
        "unmatched_no_ais": sum(1 for d in out_dets if d["result"] == "unmatched_no_ais"),
        "near_asset_any": sum(1 for d in out_dets if d["nearest_asset"] and d["nearest_asset"]["distance_m"] <= mcfg["near_asset_m"]),
        "ais_in_observed_area": sum(1 for v in vessels_obs if v.source == "ais"),
        "ais_without_detection": len(ais_wo),
        "ais_not_observable": len(not_observable),
        "dark_vessel_cards": len(dark_cards),
    }
    return {
        "scene": {
            "id": scene["id"], "item_id": det_doc["item_id"], "window_id": scene["window_id"], "kind": scene["kind"],
            "t_utc": det_doc["t_utc"], "platform": det_doc["platform"], "orbit_state": det_doc["orbit_state"],
            "reason": scene["reason"], "footprint": det_doc["footprint"], "subset_bbox": det_doc["subset_bbox"],
            "pixel_m": det_doc["pixel_m"], "valid_fraction": det_doc["valid_fraction"],
            "sea_median_db": det_doc["sea_median_db"], "geolocation_fit_rms_m": round(det_doc["geo"]["rms_m"], 1),
            "ais_coverage": "no_reception_in_subset" if no_reception else
                            {"snapshot": "recorded_ais", "recording": "recorded_ais_outside_snapshot", "none": "none"}[source],
            "ais_vessels_reporting_in_subset": reception,
            "ais_coverage_note": (
                "AIS was recorded at acquisition time, but no vessel reported inside this subset within "
                f"+/-{half / 60:.0f} min: the shore receivers feeding the stream do not cover it. Detection-only scene: "
                "echoes here show what terrestrial AIS cannot see, and nobody is called dark."
            ) if no_reception else {
                "snapshot": None,
                "recording": ("AIS from the continuous recording at acquisition time, outside the snapshot window. "
                              "Matches and dark-vessel cards are reported for this scene only; vessel evidence tiers "
                              "in the snapshot are not changed."),
                "none": ("No recorded AIS at acquisition time: detection-only scene. "
                         "Echoes are not matched and nobody is called dark."),
            }[source],
            "ais_recording_check": rec_cov,
            "quicklook": det_doc["quicklook"], "counts": counts, "detections": out_dets,
            "ais_without_detection": ais_wo, "ais_not_observable": not_observable, "benchmark_checks": bench_checks,
        },
        "tiers": tiers if source == "snapshot" and not no_reception else {},
        "dark_cards": [c | {"ais_source": source} for c in dark_cards],
    }


def pretty(obj) -> str:
    return re.sub(r"\[\s+([-\deE.,\s]+?)\s+\]", lambda m: "[" + re.sub(r"\s+", "", m.group(1)) + "]",
                  json.dumps(obj, ensure_ascii=False, indent=1)) + "\n"


def main() -> int:
    cfg = load_json(CONFIG_DET)
    mcfg = cfg["match"]
    sc = load_json(CONFIG_SCENES)
    deck = load_json(DECK)
    lengths = {v["id"]: v.get("length_m") for v in deck["vessels"]}
    ctx = asset_context()
    span = snapshot_span()

    scenes_out, all_tiers, dark_cards = [], {}, []
    for s in sc["scenes"]:
        if not (DERIVED / f"{s['id']}.detections.json").exists():
            log(f"{s['id']}: no detections file, run detect_ships.py first; skipped")
            continue
        r = process_scene(s, mcfg, lengths, ctx, span)
        scenes_out.append(r["scene"])
        for vid, tr in r["tiers"].items():
            cand = tr | {"scene_id": s["id"], "t_utc": r["scene"]["t_utc"]}
            prev = all_tiers.get(vid)
            # kilka scen w snapshocie: potwierdzenie wygrywa z kandydatem integralności, potem scena późniejsza
            if prev is None or (cand["evidence_tier"] == "sar_confirmed", cand["t_utc"]) > (
                    prev["evidence_tier"] == "sar_confirmed", prev["t_utc"]):
                all_tiers[vid] = cand
        dark_cards += r["dark_cards"]
        c = r["scene"]["counts"]
        log(f"{s['id']}: {c['detections']} det, matched {c['matched']}, unmatched near asset {c['unmatched_near_asset']}, "
            f"no-AIS {c['unmatched_no_ais']}, AIS w/o det {c['ais_without_detection']}, coverage {r['scene']['ais_coverage']}")

    # alerts_deck: tylko poziom dowodu, nigdy wynik
    changed = 0
    for v in deck["vessels"]:
        prev = v.pop("sar", None)
        if v["id"] in all_tiers:
            t = all_tiers[v["id"]]
            v["evidence_tier"] = t["evidence_tier"]
            if t["evidence_tier"] in TIER_TO_WIRE:
                v["evidence"] = TIER_TO_WIRE[t["evidence_tier"]]
            v["sar"] = t
            changed += 1
        elif prev is not None:
            v["evidence_tier"] = "ais_only"
            v["evidence"] = "AIS_ONLY"
    checks = {c["vessel_id"]: (s["id"], c) for s in scenes_out for c in s["benchmark_checks"]}
    for card in deck.get("benchmark_cards", []):
        card.pop("sar_check", None)
        wid = card.get("window_id")
        if wid in checks:
            sid, c = checks[wid]
            card["sar_check"] = {"scene_id": sid, "result": c["result"], "echoes_within_uncertainty": c["echoes_within_uncertainty"],
                                 "note": c["note"]}
            card["evidence_tier"] = c["evidence_tier"]
        else:
            w = next((w for w in sc["windows"] if w["window_id"] == wid), None)
            if w is not None:
                card["sar_check"] = {"scene_id": None, "result": "no_scene", "echoes_within_uncertainty": None,
                                     "note": w["note"]}
    deck["sar_dark_cards"] = dark_cards
    DECK.write_text(pretty(deck), encoding="utf-8")

    tiers_count: dict[str, int] = {}
    for v in deck["vessels"]:
        tiers_count[v["evidence_tier"]] = tiers_count.get(v["evidence_tier"], 0) + 1
    doc = {
        "schema_version": 1,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": SOURCE,
        "license": LICENSE,
        "script": "scripts/sar/detect_ships.py, scripts/sar/match_ais.py",
        "method": ("Calibrated sigma0 VV subset (~20 m), land mask (Natural Earth + EMODnet DTM above -2 m) "
                   "with a 500 m coastal buffer, fixed-structure mask (traps.geojson), CA-CFAR, connected components; "
                   "one-to-one nearest-first matching to AIS interpolated to acquisition time. Lengths are rough pixel extents."),
        "note": ("Evidence tier never changes the Cable Risk Score. Sentinel-1C/1D on-board AIS is restricted and not used. "
                 "Scenes without recorded AIS at acquisition time are detection-only."),
        "detection_config_version": cfg["version"],
        "match_config": {k: v for k, v in mcfg.items() if not k.startswith("_")},
        "windows_without_scene": [{"window_id": w["window_id"], "note": w["note"]} for w in sc["windows"] if not w["selected"]],
        "pending_scenes": [p | {"window_id": w["window_id"]} for w in sc["windows"] for p in w.get("pending") or []],
        "evidence_tiers": tiers_count,
        "dark_vessel_cards": dark_cards,
        "scenes": scenes_out,
    }
    OUT.write_text(pretty(doc), encoding="utf-8")
    log(f"{OUT.relative_to(ROOT)}: {len(scenes_out)} scenes; tiers {tiers_count}; vessels changed {changed}; "
        f"dark cards {len(dark_cards)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
