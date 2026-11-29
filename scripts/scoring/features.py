"""
Epizody nad obiektem, cztery cechy ciągnięcia kotwicy (zarys 4.4) i integralność pozycji (zarys 4.8).

Epizod = ciągły ciąg punktów w odległości <= episode.buffer_m od kabla/rurociągu; przerwa w raportach
dłuższa niż episode.max_gap_s rozcina epizod. Cechy (klucze jak FeatureId w lib/data/contract.ts):
  speed_drop          F1  1 - mediana SOG w epizodzie / baza
  heading_divergence  F2  mediana |heading - COG| (0-180°), tylko gęsty AIS, ważny heading, spokojne morze
  slow_distance       F3  km wzdłuż śladu w buforze przy obniżonej prędkości i głębokości w zasięgu kotwicy
  speed_jitter        F4  odporne odchylenie standardowe ΔSOG między kolejnymi raportami, tylko gęsty AIS
Wartość None zawsze idzie z powodem (null_reason): brak danych to nie zero.
"""
from __future__ import annotations

import math
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from benchmarks.geo import haversine_m  # noqa: E402

from .context import PointContext  # noqa: E402
from .trajectories import KN_M_PER_S, Trajectory  # noqa: E402

FEATURE_IDS = ("speed_drop", "heading_divergence", "slow_distance", "speed_jitter")


@dataclass
class Episode:
    i0: int
    i1: int
    asset_id: str | None
    min_dist_m: float
    t_start: float
    t_end: float
    distance_km: float


@dataclass
class FeatureValue:
    value: float | None
    null_reason: str | None = None
    detail: dict[str, Any] = field(default_factory=dict)


# ── epizody ──────────────────────────────────────────────────────
def track_km(lat: np.ndarray, lon: np.ndarray) -> float:
    return sum(haversine_m(lat[i], lon[i], lat[i + 1], lon[i + 1]) for i in range(lat.size - 1)) / 1000.0


def find_episodes(tr: Trajectory, ctx: PointContext, cfg: dict[str, Any]) -> list[Episode]:
    """Epizody osobno dla każdego obiektu z ctx.near (kable leżące obok siebie dają osobne epizody)."""
    ec = cfg["episode"]
    out: list[Episode] = []
    for aid, dist in ctx.near.items():
        inside = dist <= ec["buffer_m"]
        runs: list[tuple[int, int]] = []
        start = None
        for i in range(tr.n):
            gap = i > 0 and tr.t[i] - tr.t[i - 1] > ec["max_gap_s"]
            if start is not None and (not inside[i] or gap):
                runs.append((start, i - 1))
                start = None
            if inside[i] and start is None:
                start = i
        if start is not None:
            runs.append((start, tr.n - 1))
        for i0, i1 in runs:
            if i1 - i0 + 1 < ec["min_points"]:
                continue
            k = i0 + int(np.argmin(dist[i0:i1 + 1]))
            out.append(Episode(
                i0=i0, i1=i1, asset_id=aid, min_dist_m=float(dist[k]),
                t_start=float(tr.t[i0]), t_end=float(tr.t[i1]),
                distance_km=track_km(tr.lat[i0:i1 + 1], tr.lon[i0:i1 + 1]),
            ))
    return sorted(out, key=lambda e: (e.t_start, e.asset_id or ""))


# ── baza prędkości ───────────────────────────────────────────────
class FleetBaseline:
    """Mediana SOG tej samej klasy statku w tej samej komórce siatki (poza buforami, w ruchu), bez danego statku."""

    def __init__(self, cfg: dict[str, Any]):
        self.grid = cfg["speed_drop"]["fleet_grid_deg"]
        self.min_points = cfg["speed_drop"]["fleet_min_points"]
        self.min_moving = cfg["behavior"]["min_moving_kn"]
        self.buffer_m = cfg["episode"]["buffer_m"]
        self._cells: dict[tuple[str, int, int], list[tuple[str, float]]] = defaultdict(list)

    def cell(self, lat: float, lon: float) -> tuple[int, int]:
        return math.floor(lat / self.grid), math.floor(lon / self.grid)

    def add(self, tr: Trajectory, ctx: PointContext) -> None:
        ok = (tr.sog > self.min_moving) & (ctx.asset_dist_m > self.buffer_m)
        for i in np.flatnonzero(ok):
            self._cells[(tr.ship_class, *self.cell(tr.lat[i], tr.lon[i]))].append((tr.vessel_id, float(tr.sog[i])))

    def lookup(self, ship_class: str, lat: float, lon: float, exclude: str) -> tuple[float | None, int]:
        vals = [s for vid, s in self._cells.get((ship_class, *self.cell(lat, lon)), []) if vid != exclude]
        if len(vals) < self.min_points:
            return None, len(vals)
        return float(np.median(vals)), len(vals)


def speed_baseline(tr: Trajectory, ctx: PointContext, ep: Episode, cfg: dict[str, Any], fleet: FleetBaseline | None) -> dict[str, Any]:
    """
    Baza: własna mediana SOG w oknie przed epizodem (poza buforami, w ruchu) -> własna po epizodzie
    (gdy speed_drop.post_episode_fallback; np. epizod od początku okna snapshotu) -> flota -> brak.
    """
    sc = cfg["speed_drop"]
    win = sc["baseline_window_h"] * 3600
    ok = (ctx.asset_dist_m > cfg["episode"]["buffer_m"]) & (tr.sog > cfg["behavior"]["min_moving_kn"])
    before = ok & (tr.t >= ep.t_start - win) & (tr.t < ep.t_start)
    n_own = int(before.sum())
    if n_own >= sc["min_baseline_points"]:
        return {"kn": float(np.median(tr.sog[before])), "source": "own", "n": n_own}
    if sc["post_episode_fallback"]:
        after = ok & (tr.t > ep.t_end) & (tr.t <= ep.t_end + win)
        if int(after.sum()) >= sc["min_baseline_points"]:
            return {"kn": float(np.median(tr.sog[after])), "source": "own_after", "n": int(after.sum())}
    if fleet is not None:
        mid = (ep.i0 + ep.i1) // 2
        kn, n = fleet.lookup(tr.ship_class, float(tr.lat[mid]), float(tr.lon[mid]), tr.vessel_id)
        if kn is not None:
            return {"kn": kn, "source": "fleet_cell", "n": n}
    return {"kn": None, "source": None, "n": n_own}


def anchor_reach_m(length_m: float | None, cfg: dict[str, Any]) -> tuple[float, str, bool]:
    """(głębokość zasięgu kotwicy m, klasa, czy długość była nieznana)."""
    ac = cfg["anchor_reach"]
    if length_m:
        for c in ac["classes"]:
            if c["max_length_m"] is None or length_m < c["max_length_m"]:
                return float(c["reach_depth_m"]), c["name"], False
    c = next(c for c in ac["classes"] if c["name"] == ac["unknown_length_class"])
    return float(c["reach_depth_m"]), c["name"], True


# ── cechy ────────────────────────────────────────────────────────
def _wrap180(d: np.ndarray) -> np.ndarray:
    return np.abs((d + 180.0) % 360.0 - 180.0)


def _band(x: float, b: dict[str, float]) -> float:
    """Ta sama funkcja trapezowa co score.band (bez importu, żeby uniknąć cyklu)."""
    def up(v, lo, hi):
        return 0.0 if v <= lo else 1.0 if v >= hi else (v - lo) / (hi - lo)
    return min(up(x, b["lo_zero"], b["lo_full"]), 1.0 - up(x, b["hi_full"], b["hi_zero"]))


def windowed_speed_drop(
    t: np.ndarray, sog: np.ndarray, base_kn: float, min_moving: float, win: dict[str, Any], band_cfg: dict[str, float],
) -> FeatureValue | None:
    """
    Spadek prędkości w oknach kroczących [t_k - window_s, t_k] w epizodzie (tylko wstecz, więc przyczynowo).
    Wybieramy okno o najwyższej funkcji pożądania (pasmo speed_drop.band; postój = 0); remis: wcześniejsze okno.
    None, gdy żadne okno nie ma min_points raportów z SOG (wtedy zostaje mediana epizodu z v1.0).
    """
    ok = np.isfinite(sog)
    best: tuple[float, float, bool, float, int] | None = None  # (desirability, drop, stationary, t_end, n)
    for k in range(t.size):
        m = ok & (t <= t[k]) & (t >= t[k] - win["window_s"])
        n = int(m.sum())
        if n < win["min_points"]:
            continue
        med = float(np.median(sog[m]))
        drop = 1.0 - med / base_kn
        stationary = med <= min_moving
        des = 0.0 if stationary else _band(drop, band_cfg)
        if best is None or des > best[0]:
            best = (des, drop, stationary, float(t[k]), n)
    if best is None:
        return None
    return FeatureValue(best[1], detail={"stationary": best[2], "window": "trailing", "window_end_t": best[3], "window_n": best[4]})


def compute_features(
    tr: Trajectory, ctx: PointContext, ep: Episode, cfg: dict[str, Any],
    fleet: FleetBaseline | None = None, hs_m: float | None = None,
) -> tuple[dict[str, FeatureValue], dict[str, Any]]:
    """Cechy F1-F4 dla epizodu. Zwraca (cechy, diagnostyka: baza, zasięg kotwicy, głębokość)."""
    bc = cfg["behavior"]
    min_moving = bc["min_moving_kn"]
    s = slice(ep.i0, ep.i1 + 1)
    sog, cog, hdg = tr.sog[s], tr.cog[s], tr.heading[s]
    depth = ctx.depth_m[s]
    base = speed_baseline(tr, ctx, ep, cfg, fleet)
    reach, reach_class, length_unknown = anchor_reach_m(tr.length_m, cfg)
    depth_valid = depth[~np.isnan(depth)]
    diag = {
        "baseline": base, "anchor_reach_m": reach, "length_class": reach_class, "length_unknown": length_unknown,
        "depth_median_m": float(np.median(depth_valid)) if depth_valid.size else None,
        "sog_median_kn": float(np.nanmedian(sog)) if np.isfinite(sog).any() else None,
        "hs_m": hs_m,
    }
    out: dict[str, FeatureValue] = {}

    # F1: spadek prędkości (v1.0: mediana całego epizodu; v1.1: najlepsze okno kroczące, speed_drop.window)
    med = diag["sog_median_kn"]
    if med is None:
        out["speed_drop"] = FeatureValue(None, "no_sog")
    elif base["kn"] is None:
        out["speed_drop"] = FeatureValue(None, "no_baseline")
    else:
        out["speed_drop"] = FeatureValue(1.0 - med / base["kn"], detail={"stationary": med <= min_moving})
        win = cfg["speed_drop"].get("window")
        if win:
            best = windowed_speed_drop(tr.t[s], sog, base["kn"], min_moving, win, cfg["speed_drop"]["band"])
            if best is not None:
                out["speed_drop"] = best
            else:
                out["speed_drop"].detail["window"] = "fallback_episode_median"

    # F2: rozjazd kursu dziobu i COG
    if tr.density != "dense":
        out["heading_divergence"] = FeatureValue(None, "reconstructed_track" if tr.density == "reconstructed" else "sparse_ais")
    elif not np.isfinite(hdg).any():
        out["heading_divergence"] = FeatureValue(None, "no_heading")
    elif hs_m is not None and hs_m > cfg["heading_divergence"]["calm_sea_max_hs_m"]:
        out["heading_divergence"] = FeatureValue(None, "rough_sea", {"hs_m": hs_m})
    else:
        ok = np.isfinite(hdg) & np.isfinite(cog) & (sog > min_moving)
        if ok.sum() < bc["min_valid_points"]:
            out["heading_divergence"] = FeatureValue(None, "too_few_valid_points", {"n": int(ok.sum())})
        else:
            out["heading_divergence"] = FeatureValue(float(np.median(_wrap180(hdg[ok] - cog[ok]))), detail={"n": int(ok.sum())})

    # F3: dystans z obniżoną prędkością nad obiektem w zasięgu kotwicy
    if base["kn"] is None:
        out["slow_distance"] = FeatureValue(None, "no_baseline")
    elif not depth_valid.size:
        out["slow_distance"] = FeatureValue(None, "depth_missing")
    else:
        v_max = base["kn"] * (1.0 - cfg["speed_drop"]["band"]["lo_full"])
        ok = (sog > min_moving) & (sog <= v_max) & ~np.isnan(depth) & (depth <= reach)
        lat, lon = tr.lat[s], tr.lon[s]
        km = sum(
            haversine_m(lat[i], lon[i], lat[i + 1], lon[i + 1]) for i in range(ok.size - 1) if ok[i] and ok[i + 1]
        ) / 1000.0
        out["slow_distance"] = FeatureValue(km, detail={"reduced_max_kn": v_max})

    # F4: szarpanie prędkości (tylko gęsty AIS)
    dt = np.diff(tr.t[s])
    med_dt = float(np.median(dt)) if dt.size else None
    if tr.density == "reconstructed":
        out["speed_jitter"] = FeatureValue(None, "reconstructed_track")
    elif med_dt is None or med_dt > cfg["trajectory"]["dense_interval_s"]:
        out["speed_jitter"] = FeatureValue(None, "sparse_ais", {"median_interval_s": med_dt})
    else:
        ds = np.diff(sog)
        ds = ds[np.isfinite(ds)]
        if ds.size < bc["min_valid_points"]:
            out["speed_jitter"] = FeatureValue(None, "too_few_valid_points", {"n": int(ds.size)})
        else:
            mad = float(np.median(np.abs(ds - np.median(ds))))
            out["speed_jitter"] = FeatureValue(cfg["speed_jitter"]["mad_scale"] * mad, detail={"n": int(ds.size)})
    return out, diag


# ── integralność pozycji ─────────────────────────────────────────
def position_integrity(tr: Trajectory, cfg: dict[str, Any]) -> dict[str, Any]:
    """
    Niemożliwe skoki (prędkość wynikająca z odległości i czasu > max_plausible_kn przy dt >= min_dt_s)
    i wzorzec zdublowanego MMSI (A, B, A w krótkim czasie). Etykieta: position_integrity_anomaly, nie „spoofing”.
    """
    ic = cfg["integrity"]
    jumps, max_kn = 0, 0.0
    d = [haversine_m(tr.lat[i], tr.lon[i], tr.lat[i + 1], tr.lon[i + 1]) for i in range(tr.n - 1)]
    for i in range(tr.n - 1):
        dt = tr.t[i + 1] - tr.t[i]
        if dt < ic["min_dt_s"]:
            continue
        kn = d[i] / dt / KN_M_PER_S
        max_kn = max(max_kn, kn)
        if kn > ic["max_plausible_kn"]:
            jumps += 1
    dup = 0
    for i in range(1, tr.n - 1):
        if tr.t[i + 1] - tr.t[i - 1] > ic["duplicate_window_s"]:
            continue
        far = d[i - 1] > ic["duplicate_min_km"] * 1000 and d[i] > ic["duplicate_min_km"] * 1000
        back = haversine_m(tr.lat[i - 1], tr.lon[i - 1], tr.lat[i + 1], tr.lon[i + 1]) <= ic["duplicate_return_km"] * 1000
        if far and back:
            dup += 1
    return {
        "position_integrity_anomaly": bool(jumps or dup),
        "implied_speed_violations": jumps,
        "max_implied_kn": round(float(max_kn), 1),
        "duplicate_mmsi_suspect": dup,
    }
