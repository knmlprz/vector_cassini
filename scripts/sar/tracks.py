"""
Pozycje statków w chwili zdjęcia SAR.

  - snapshot (tracks/snapshot.json): nagrany AIS; interpolacja liniowa między dwoma raportami z ais=1,
    o ile przerwa <= max_interp_gap_s; poza końcami śladu ekstrapolacja z SOG/COG do max_extrapolation_s.
  - benchmarki (tracks/benchmarks.json): trasy ODTWORZONE z raportów; niepewność pozycji
    = większa z niepewności dwóch otaczających punktów trasy (config/benchmarks/*.waypoints.json).
    Punkt z ais=0 oznacza, że statek wtedy NIE nadawał (pozycja nie jest raportem AIS).
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import numpy as np

from .common import EARTH_R, ROOT, load_json


def parse_utc(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


@dataclass
class VesselAt:
    vessel_id: str
    lat: float
    lon: float
    source: str  # "ais" | "reconstructed"
    ais_on: bool
    uncertainty_m: float
    dt_to_report_s: float
    length_m: float | None = None
    benchmark: bool = False


def _dest(lat: float, lon: float, cog: float, dist_m: float) -> tuple[float, float]:
    d = dist_m / EARTH_R
    la, lo, th = math.radians(lat), math.radians(lon), math.radians(cog)
    la2 = math.asin(math.sin(la) * math.cos(d) + math.cos(la) * math.sin(d) * math.cos(th))
    lo2 = lo + math.atan2(math.sin(th) * math.sin(d) * math.cos(la), math.cos(d) - math.sin(la) * math.sin(la2))
    return math.degrees(la2), math.degrees(lo2)


def interp_track(rows: list[list], t: float, max_gap_s: float, max_extra_s: float, only_ais: bool = True):
    """(lat, lon, ais_on, dt_do_najbliższego_punktu) albo None. rows: [t, lat, lon, sog, cog, ais, ...]."""
    if not rows:
        return None
    pts = [r for r in rows if r[5] == 1] if only_ais else rows
    if not pts:
        return None
    ts = np.fromiter((r[0] for r in pts), float)
    i = int(np.searchsorted(ts, t))
    if 0 < i < len(pts):
        a, b = pts[i - 1], pts[i]
        if b[0] - a[0] > max_gap_s:
            return None
        f = (t - a[0]) / (b[0] - a[0]) if b[0] > a[0] else 0.0
        lat = a[1] + f * (b[1] - a[1])
        lon = a[2] + f * (b[2] - a[2])
        return lat, lon, bool(a[5] and b[5]), float(min(t - a[0], b[0] - t))
    if i < len(pts) and ts[i] == t:
        r = pts[i]
        return r[1], r[2], bool(r[5]), 0.0
    r = pts[0] if i == 0 else pts[-1]
    dt = t - r[0]
    if abs(dt) > max_extra_s:
        return None
    lat, lon = _dest(r[1], r[2], r[4], r[3] * 1852.0 / 3600.0 * dt)
    return lat, lon, bool(r[5]), float(abs(dt))


def snapshot_span(path: Path | None = None) -> tuple[float, float]:
    d = load_json(path or ROOT / "public" / "data" / "tracks" / "snapshot.json")
    ts = [r[0] for v in d["vessels"].values() for r in v]
    return (min(ts), max(ts)) if ts else (math.inf, -math.inf)


def snapshot_positions(t: float, mcfg: dict, lengths: dict[str, float | None], path: Path | None = None) -> list[VesselAt]:
    d = load_json(path or ROOT / "public" / "data" / "tracks" / "snapshot.json")
    out = []
    for vid, rows in d["vessels"].items():
        p = interp_track(rows, t, mcfg["max_interp_gap_s"], mcfg["max_extrapolation_s"], only_ais=True)
        if p is None:
            continue
        out.append(VesselAt(vid, p[0], p[1], "ais", p[2], 0.0, p[3], lengths.get(vid)))
    return out


def _waypoint_uncertainty(meta_id: str) -> list[tuple[float, float]]:
    p = ROOT / "config" / "benchmarks" / f"{meta_id}.waypoints.json"
    if not p.exists():
        return []
    wps = load_json(p)["waypoints"]
    return [(parse_utc(w["t"]), float(w.get("uncertainty_m") or 0.0)) for w in wps]


def benchmark_positions(t: float, path: Path | None = None) -> list[VesselAt]:
    d = load_json(path or ROOT / "public" / "data" / "tracks" / "benchmarks.json")
    out = []
    for vid, rows in d["vessels"].items():
        if not rows or not (rows[0][0] <= t <= rows[-1][0]):
            continue
        p = interp_track(rows, t, max_gap_s=3600, max_extra_s=0, only_ais=False)
        if p is None:
            continue
        unc = _waypoint_uncertainty(vid)
        u = 0.0
        if unc:
            before = [x for x in unc if x[0] <= t]
            after = [x for x in unc if x[0] >= t]
            cand = ([before[-1][1]] if before else []) + ([after[0][1]] if after else [])
            u = max(cand) if cand else max(x[1] for x in unc)
        meta = d.get("meta", {}).get(vid, {})
        out.append(VesselAt(vid, p[0], p[1], "reconstructed", p[2], u, p[3], meta.get("length_m"), benchmark=True))
    return out
