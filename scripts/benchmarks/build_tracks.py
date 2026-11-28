#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: trasy odtworzone dla trzech incydentów walidacyjnych (zarys, sekcje 4.1, 4.4, 6).

Wejście:
  config/benchmarks/build.json             krok interpolacji i lista benchmarków
  config/benchmarks/<id>.waypoints.json    waypointy z cytowanym źródłem i promieniem niepewności

Wyjście:
  public/data/tracks/benchmarks.json       format jak tracks/snapshot.json (columns + vessels: id -> TrackRow[])
                                           plus reconstructed, density i meta z niepewnością i źródłami
  public/data/manifest_benchmarks.json     pochodzenie (wchodzi do manifest.json przez build_manifest.py)
  public/data/manifest.json                przeliczony istniejącym helperem scripts/build_manifest.py

Zasady:
  - interpolacja po ortodromach co step_s sekund (domyślnie 60 s);
  - SOG z długości odcinka i czasu, chyba że waypoint ma prędkość ze źródła;
  - heading = null i density = "reconstructed": cechy 2 i 4 (rozjazd kursu, wahania prędkości)
    potrzebują gęstego, prawdziwego AIS i mają zwrócić „missing”; COG wynika z geometrii rekonstrukcji;
  - ais = 0 w przerwach AIS opisanych w źródłach (ais_gaps), poza nimi 1.

Tylko biblioteka standardowa. Uruchom:
    python3 scripts/benchmarks/build_tracks.py
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from geo import interpolate_waypoints, parse_utc  # noqa: E402

CFG_DIR = ROOT / "config" / "benchmarks"
DATA = ROOT / "public" / "data"
OUT = DATA / "tracks" / "benchmarks.json"
OUT_MANIFEST = DATA / "manifest_benchmarks.json"
SCHEMA_VERSION = 1
COLUMNS = ["t", "lat", "lon", "sog_kn", "cog_deg", "ais"]
SHIP_TYPES = {"cargo", "tanker", "passenger", "fishing", "tug", "other"}
URL_RE = re.compile(r"^https://\S+$")
ISO_Z = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


def now_utc() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_config() -> dict:
    cfg = json.loads((CFG_DIR / "build.json").read_text(encoding="utf-8"))
    cfg.setdefault("step_s", 60)
    return cfg


def load_waypoints(bid: str) -> dict:
    return json.loads((CFG_DIR / f"{bid}.waypoints.json").read_text(encoding="utf-8"))


def validate(doc: dict) -> list[str]:
    """Błędy kontraktu pliku waypointów (pusta lista = OK). Każda liczba musi mieć źródło."""
    err: list[str] = []
    bid = doc.get("id", "?")
    if doc.get("reconstructed") is not True:
        err.append(f"{bid}: reconstructed musi być true")
    v = doc.get("vessel") or {}
    if v.get("type") not in SHIP_TYPES:
        err.append(f"{bid}: vessel.type {v.get('type')!r} spoza {sorted(SHIP_TYPES)}")
    for s in v.get("sources", []):
        if not URL_RE.match(s):
            err.append(f"{bid}: vessel.sources: {s!r} nie jest URL-em https")
    wps = doc.get("waypoints") or []
    if len(wps) < 2:
        err.append(f"{bid}: potrzeba >= 2 waypointów")
    for i, w in enumerate(wps):
        at = f"{bid}.waypoints[{i}]"
        if not ISO_Z.match(str(w.get("t", ""))):
            err.append(f"{at}.t: oczekiwano ISO 8601 UTC z 'Z'")
        if not (-90 <= w.get("lat", 999) <= 90 and -180 <= w.get("lon", 999) <= 180):
            err.append(f"{at}: lat/lon poza zakresem")
        if not isinstance(w.get("uncertainty_m"), (int, float)) or w["uncertainty_m"] <= 0:
            err.append(f"{at}.uncertainty_m: oczekiwano liczby > 0")
        if not URL_RE.match(str(w.get("source", ""))):
            err.append(f"{at}.source: brak URL-a źródła")
        if w.get("sog_kn") is not None and not isinstance(w["sog_kn"], (int, float)):
            err.append(f"{at}.sog_kn: liczba albo null")
        if not w.get("note"):
            err.append(f"{at}.note: opisz, jak wyprowadzono pozycję")
    for g in doc.get("ais_gaps", []):
        if not URL_RE.match(str(g.get("source", ""))):
            err.append(f"{bid}.ais_gaps: brak URL-a źródła")
    for d in doc.get("damaged", []):
        if not (d.get("asset_id") or d.get("line_id")):
            err.append(f"{bid}.damaged: potrzebny asset_id albo line_id")
        if not URL_RE.match(str(d.get("failure_source", ""))):
            err.append(f"{bid}.damaged: brak URL-a źródła czasu awarii")
    return err


def in_gap(t: float, gaps: list[dict]) -> bool:
    return any(parse_utc(g["start_utc"]).timestamp() <= t < parse_utc(g["end_utc"]).timestamp() for g in gaps)


def build_one(doc: dict, step_s: int) -> tuple[list[list], dict]:
    pts = interpolate_waypoints(doc["waypoints"], step_s)
    gaps = doc.get("ais_gaps", [])
    rows = [
        [int(round(p["t"])), round(p["lat"], 5), round(p["lon"], 5), round(p["sog_kn"], 2),
         round(p["cog_deg"], 1), 0 if in_gap(p["t"], gaps) else 1]
        for p in pts
    ]
    sources: list[str] = []
    for s in (
        doc["vessel"].get("sources", [])
        + [u for w in doc["waypoints"] for u in [w["source"], *w.get("sources", [])]]
        + [g["source"] for g in gaps]
        + [d["failure_source"] for d in doc.get("damaged", [])]
    ):
        if s not in sources:
            sources.append(s)
    v = doc["vessel"]
    meta = {
        "name": v["name"],
        "imo": v.get("imo"),
        "mmsi": v.get("mmsi"),
        "flag": v.get("flag"),
        "ship_type": v["type"],
        "length_m": v.get("length_m"),
        "window_id": doc.get("window_id", doc["id"]),
        "reconstructed": True,
        "density": "reconstructed",
        # brak kursu dziobu: cecha „rozjazd kursu” ma zwrócić missing
        "heading": None,
        "cog_basis": "reconstructed",
        "sog_basis": [p["sog_basis"] for p in pts],
        "waypoint_index": [p["waypoint"] for p in pts],
        "uncertainty_m": [int(round(p["uncertainty_m"])) for p in pts],
        "waypoints": doc["waypoints"],
        "ais_gaps": gaps,
        "damaged": doc.get("damaged", []),
        "todo_verify": doc.get("todo_verify", []),
        "sources": sources,
    }
    return rows, meta


def main() -> int:
    cfg = load_config()
    step_s = int(cfg["step_s"])
    vessels: dict[str, list] = {}
    meta: dict[str, dict] = {}
    errors: list[str] = []
    for bid in cfg["benchmarks"]:
        doc = load_waypoints(bid)
        e = validate(doc)
        if e:
            errors += e
            continue
        rows, m = build_one(doc, step_s)
        vessels[bid], meta[bid] = rows, m
        print(f"[benchmarks] {bid}: {len(doc['waypoints'])} waypointów -> {len(rows)} punktów co {step_s} s")
    if errors:
        print("[benchmarks] błędy w config/benchmarks/:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1

    out = {
        "schema_version": SCHEMA_VERSION,
        "generated_utc": now_utc(),
        # benchmarki nie należą do snapshotu: każdy ślad ma własne okno (window_id w meta)
        "snapshot_utc": None,
        "reconstructed": True,
        "density": "reconstructed",
        "step_s": step_s,
        "note": "Reconstructed tracks from public reporting, not recorded AIS. Positions are derived from "
                "descriptions in the cited sources (see meta.*.waypoints[].note) and carry an uncertainty radius. "
                "Heading is not available; COG follows the reconstructed great-circle path.",
        "columns": COLUMNS,
        "vessels": vessels,
        "meta": meta,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    all_sources = sorted({s for m in meta.values() for s in m["sources"]})
    OUT_MANIFEST.write_text(json.dumps({
        "generated_utc": out["generated_utc"],
        "script": "scripts/benchmarks/build_tracks.py",
        "file": "public/data/tracks/benchmarks.json",
        "inputs": ["config/benchmarks/build.json"] + [f"config/benchmarks/{b}.waypoints.json" for b in vessels],
        "method": f"Great-circle interpolation every {step_s} s between sourced waypoints; SOG from segment "
                  "distance/time unless sourced; heading null; density 'reconstructed'.",
        "reconstructed": True,
        "benchmarks": {b: {"waypoints": len(meta[b]["waypoints"]), "points": len(vessels[b])} for b in vessels},
        "dossier": "docs/benchmarks/SOURCES.md",
        "sources": all_sources,
        "license": "Positions derived from cited public reporting (facts, paraphrased). Cable/pipeline geometry: "
                   "see manifest_seabed.json (EMODnet, OSM ODbL, TeleGeography non-commercial).",
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"[benchmarks] {OUT.relative_to(ROOT)} · {OUT_MANIFEST.relative_to(ROOT)}")

    import build_manifest  # istniejący helper: scripts/build_manifest.py
    return build_manifest.main()


if __name__ == "__main__":
    sys.exit(main())
