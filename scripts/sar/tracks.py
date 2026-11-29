"""
Pozycje statków w chwili zdjęcia SAR.

  - snapshot (tracks/snapshot.json): nagrany AIS; interpolacja liniowa między dwoma raportami z ais=1,
    o ile przerwa <= max_interp_gap_s; poza końcami śladu (albo przy dłuższej przerwie, od bliższego raportu)
    ekstrapolacja z SOG/COG do max_extrapolation_s. Statek stojący (SOG < stationary_sog_kn, np. na kotwicy)
    zachowuje ostatnią pozycję do max_stationary_gap_s: strumień aisstream.io podaje takie statki rzadko
    (mediana ok. 3 min, często 10–50 min przerwy), a kotwica przesuwa się o setki metrów, nie kilometry.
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


def interp_track(rows: list[list], t: float, max_gap_s: float, max_extra_s: float, only_ais: bool = True,
                 stationary_sog_kn: float | None = None, max_stationary_gap_s: float = 0.0,
                 stationary_max_drift_m: float = 500.0):
    """
    (lat, lon, ais_on, dt_do_najbliższego_punktu) albo None. rows: [t, lat, lon, sog, cog, ais, ...].

    stationary_sog_kn = None wyłącza regułę statku stojącego (benchmarki, testy starego zachowania).
    """
    if not rows:
        return None
    pts = [r for r in rows if r[5] == 1] if only_ais else rows
    if not pts:
        return None

    def still(r) -> bool:
        return stationary_sog_kn is not None and r[3] is not None and r[3] < stationary_sog_kn

    def extrapolate(r, allow_hold: bool = True):
        dt = t - r[0]
        if abs(dt) <= max_extra_s:
            lat, lon = _dest(r[1], r[2], r[4], r[3] * 1852.0 / 3600.0 * dt)
            return lat, lon, bool(r[5]), float(abs(dt))
        if allow_hold and still(r) and abs(dt) <= max_stationary_gap_s:
            return r[1], r[2], bool(r[5]), float(abs(dt))
        return None

    ts = np.fromiter((r[0] for r in pts), float)
    i = int(np.searchsorted(ts, t))
    if i < len(pts) and ts[i] == t:
        r = pts[i]
        return r[1], r[2], bool(r[5]), 0.0
    if 0 < i < len(pts):
        a, b = pts[i - 1], pts[i]
        gap = b[0] - a[0]
        moved = float(_hav(a[1], a[2], b[1], b[2]))
        if gap <= max_gap_s or (still(a) and still(b) and gap <= max_stationary_gap_s and moved <= stationary_max_drift_m):
            f = (t - a[0]) / gap if gap > 0 else 0.0
            lat = a[1] + f * (b[1] - a[1])
            lon = a[2] + f * (b[2] - a[2])
            return lat, lon, bool(a[5] and b[5]), float(min(t - a[0], b[0] - t))
        # długa przerwa: tylko od bliższego raportu (krótka ekstrapolacja albo statek stojący);
        # pozycję statku stojącego trzymamy tylko, gdy drugi raport temu nie przeczy (np. wleczona kotwica)
        near_first = sorted((a, b), key=lambda r: abs(t - r[0]))
        for r in near_first:
            p = extrapolate(r, allow_hold=moved <= stationary_max_drift_m)
            if p is not None:
                return p
        return None
    return extrapolate(pts[0] if i == 0 else pts[-1])


def _hav(lat1, lon1, lat2, lon2) -> float:
    from .common import haversine_m

    return float(haversine_m(lat1, lon1, lat2, lon2))


def interp_kwargs(mcfg: dict) -> dict:
    """Parametry interp_track dla nagranego AIS z config/sar_detection.json (match)."""
    return {"max_gap_s": mcfg["max_interp_gap_s"], "max_extra_s": mcfg["max_extrapolation_s"], "only_ais": True,
            "stationary_sog_kn": mcfg.get("stationary_sog_kn"),
            "max_stationary_gap_s": mcfg.get("max_stationary_gap_s", 0.0),
            "stationary_max_drift_m": mcfg.get("stationary_max_drift_m", 500.0)}


def snapshot_span(path: Path | None = None) -> tuple[float, float]:
    d = load_json(path or ROOT / "public" / "data" / "tracks" / "snapshot.json")
    ts = [r[0] for v in d["vessels"].values() for r in v]
    return (min(ts), max(ts)) if ts else (math.inf, -math.inf)


def snapshot_positions(t: float, mcfg: dict, lengths: dict[str, float | None], path: Path | None = None) -> list[VesselAt]:
    d = load_json(path or ROOT / "public" / "data" / "tracks" / "snapshot.json")
    out = []
    for vid, rows in d["vessels"].items():
        p = interp_track(rows, t, **interp_kwargs(mcfg))
        if p is None:
            continue
        out.append(VesselAt(vid, p[0], p[1], "ais", p[2], 0.0, p[3], lengths.get(vid)))
    return out


RAW_AIS = ROOT / "data" / "ais" / "raw"


def recording_hours(raw: Path | None = None) -> set[int]:
    """Początki godzin (epoch s), dla których jest zamknięty plik nagrania AIS (scripts/ais/record_ais.py)."""
    from ais.build_snapshot import hour_files

    return {int(h) for h, _ in hour_files(raw or RAW_AIS, None, None)}


def recording_covers(t: float, half_s: float, hours: set[int]) -> bool:
    """Czy pliki nagrania obejmują cały przedział t ± half_s (luki wewnątrz godzin sprawdza recording_rows)."""
    h0, h1 = int((t - half_s) // 3600 * 3600), int((t + half_s) // 3600 * 3600)
    return all(h in hours for h in range(h0, h1 + 1, 3600))


def recording_rows(t: float, half_s: float, gap_s: float, raw: Path | None = None) -> tuple[dict, dict, dict]:
    """
    Ślady AIS z surowego nagrania w oknie t ± half_s, w formacie snapshotu: {mmsi: [[t, lat, lon, sog, cog, 1], ...]}.

    Te same reguły co scripts/ais/build_snapshot.py: tylko PositionReport (klasa A), poprawny MMSI, bez wierszy
    z SOG/COG „niedostępne” (ITU-R M.1371). Zwraca też długości z ShipStaticData i opis pokrycia:
    największa przerwa między wiadomościami w oknie (z krańcami okna) musi być <= gap_s, inaczej
    pokrycie jest niepełne i scena nie może nikogo nazwać „ciemnym”.
    """
    import gzip
    import json

    from ais.build_snapshot import hour_files, msg_time, parse_iso, valid_mmsi

    scfg = load_json(ROOT / "config" / "scoring_config_v1.1.json")["trajectory"]  # aktywny config (jak scripts/scoring.CONFIG_PATH)
    sog_na, cog_na = scfg["sog_not_available_kn"], scfg["cog_not_available_deg"]
    t0, t1 = t - half_s, t + half_s
    rows: dict[str, list[list]] = {}
    lengths: dict[str, float | None] = {}
    rx_all: list[float] = []
    for _, path in hour_files(raw or RAW_AIS, t0, t1):
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            for line in fh:
                try:
                    rec = json.loads(line)
                    rx = parse_iso(rec["rx"])
                    msg = rec["msg"]
                except (ValueError, KeyError, TypeError):
                    continue
                if not (t0 <= rx <= t1):
                    continue
                rx_all.append(rx)
                mt = msg.get("MessageType")
                if mt not in ("PositionReport", "ShipStaticData"):
                    continue
                body = msg.get("Message", {}).get(mt, {})
                meta = msg.get("MetaData", {})
                mmsi = body.get("UserID") or meta.get("MMSI")
                if not isinstance(mmsi, int) or not valid_mmsi(mmsi) or not body.get("Valid", True):
                    continue
                vid = str(mmsi)
                if mt == "ShipStaticData":
                    dim = body.get("Dimension") or {}
                    ln = (dim.get("A", 0) or 0) + (dim.get("B", 0) or 0)
                    lengths[vid] = ln or None
                    continue
                lat, lon, sog, cog = body.get("Latitude"), body.get("Longitude"), body.get("Sog"), body.get("Cog")
                if lat is None or lon is None or sog is None or cog is None or sog >= sog_na or cog >= cog_na:
                    continue
                rows.setdefault(vid, []).append([int(round(msg_time(meta, rx))), lat, lon, sog, cog, 1])
    for vid in rows:
        rows[vid].sort(key=lambda r: r[0])
    rx_all.sort()
    edges = [t0] + rx_all + [t1]
    max_gap = max((b - a for a, b in zip(edges, edges[1:])), default=t1 - t0)
    coverage = {"window_s": [round(t0), round(t1)], "messages": len(rx_all), "max_gap_s": round(max_gap, 1),
                "complete": bool(rx_all) and max_gap <= gap_s}
    return rows, lengths, coverage


def reports_in_bbox(tracks: dict, bbox: list[float], t: float, half_s: float) -> int:
    """Liczba statków z co najmniej jednym raportem AIS w wycinku w oknie t ± half_s (miara zasięgu odbiorników)."""
    x0, y0, x1, y1 = bbox
    return sum(1 for rows in tracks.values()
               if any(abs(r[0] - t) <= half_s and x0 <= r[2] <= x1 and y0 <= r[1] <= y1 for r in rows))


def recording_positions(t: float, mcfg: dict, rows: dict, lengths: dict) -> list[VesselAt]:
    out = []
    for vid, r in rows.items():
        p = interp_track(r, t, **interp_kwargs(mcfg))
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


def ambiguous_reach(tracks: dict, t: float, window_s: float, tol_m: float, exclude: set[str],
                    min_sog_kn: float = 0.5) -> list[tuple[str, float, float, float]]:
    """
    Statki AIS, które nadały w t ± window_s, ale nie mają pozycji w chwili zdjęcia (exclude = statki z pozycją).
    Dla każdego raportu: (vessel_id, lat, lon, promień zasięgu w m) = tolerancja + SOG·|Δt| (min. min_sog_kn).
    Echo w takim zasięgu mogło pochodzić od tego statku: nie wolno go nazwać „ciemnym”.
    """
    out = []
    for vid, rows in tracks.items():
        if vid in exclude:
            continue
        for r in rows:
            dt = abs(r[0] - t)
            if dt > window_s or (len(r) > 5 and r[5] != 1):
                continue
            sog = max(r[3] or 0.0, min_sog_kn)
            out.append((vid, r[1], r[2], tol_m + sog * 1852.0 / 3600.0 * dt))
    return out
