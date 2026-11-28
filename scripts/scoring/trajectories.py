"""
Trajektorie na statek z rekordów AIS (albo w formacie tracks/*.json).

Czyszczenie: wartości „niedostępne” wg ITU-R M.1371 -> NaN, odrzucenie niemożliwych czasów
i współrzędnych, sortowanie, usunięcie duplikatów czasu. Statystyki odstępów raportów dają gęstość:
dense (mediana odstępu <= trajectory.dense_interval_s), sparse albo reconstructed (trasa odtworzona).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Iterable

import numpy as np

KN_M_PER_S = 1852.0 / 3600.0  # 1 węzeł w m/s (definicja jednostki)


@dataclass
class Trajectory:
    vessel_id: str
    mmsi: str | None
    ship_class: str
    ais_type_code: int | None
    length_m: float | None
    t: np.ndarray
    lat: np.ndarray
    lon: np.ndarray
    sog: np.ndarray
    cog: np.ndarray
    heading: np.ndarray
    reconstructed: bool = False
    density: str = "sparse"
    median_interval_s: float | None = None
    dropped: dict[str, int] = field(default_factory=dict)

    @property
    def n(self) -> int:
        return int(self.t.size)


def ship_class_from_code(code: int | None, cfg: dict[str, Any]) -> str:
    """Klasa statku z numerycznego typu AIS (ais_ship_type_classes w configu); brak dopasowania = other."""
    if code is None:
        return "other"
    for cls, ranges in cfg["ais_ship_type_classes"].items():
        if any(lo <= code <= hi for lo, hi in ranges):
            return cls
    return "other"


def _nan_if(v: Any, na: float | None = None) -> float:
    if v is None:
        return math.nan
    try:
        x = float(v)
    except (TypeError, ValueError):
        return math.nan
    if not math.isfinite(x) or (na is not None and x >= na):
        return math.nan
    return x


def build_trajectory(
    vessel_id: str,
    records: Iterable[dict[str, Any]],
    cfg: dict[str, Any],
    *,
    snapshot_t: float,
    mmsi: str | None = None,
    ship_class: str | None = None,
    ais_type_code: int | None = None,
    length_m: float | None = None,
    reconstructed: bool = False,
) -> Trajectory:
    """
    records: słowniki z kluczami t (unix s), lat, lon, sog, cog, heading (opcjonalnie).
    Czasy spoza [snapshot - max_past_s, snapshot + max_future_s] są niemożliwe i wypadają.
    """
    tc = cfg["trajectory"]
    t_min = snapshot_t - tc["max_past_s"]
    t_max = snapshot_t + tc["max_future_s"]
    rows: list[tuple[float, float, float, float, float, float]] = []
    dropped = {"bad_time": 0, "bad_position": 0, "duplicate_time": 0}
    for r in records:
        t = _nan_if(r.get("t"))
        if math.isnan(t) or t < t_min or t > t_max:
            dropped["bad_time"] += 1
            continue
        lat, lon = _nan_if(r.get("lat")), _nan_if(r.get("lon"))
        if math.isnan(lat) or math.isnan(lon) or abs(lat) > 90 or abs(lon) > 180:
            dropped["bad_position"] += 1
            continue
        sog = _nan_if(r.get("sog"), tc["sog_not_available_kn"])
        cog = _nan_if(r.get("cog"), tc["cog_not_available_deg"])
        hdg = _nan_if(r.get("heading"), tc["heading_not_available_deg"])
        rows.append((t, lat, lon, sog, cog, hdg))
    rows.sort(key=lambda x: x[0])
    clean: list[tuple[float, float, float, float, float, float]] = []
    for row in rows:
        if clean and row[0] == clean[-1][0]:
            dropped["duplicate_time"] += 1
            continue
        clean.append(row)
    arr = np.array(clean, dtype=float).reshape(-1, 6)
    cls = ship_class or ship_class_from_code(ais_type_code, cfg)
    tr = Trajectory(
        vessel_id=vessel_id, mmsi=mmsi, ship_class=cls, ais_type_code=ais_type_code,
        length_m=float(length_m) if length_m else None,
        t=arr[:, 0], lat=arr[:, 1], lon=arr[:, 2], sog=arr[:, 3], cog=arr[:, 4], heading=arr[:, 5],
        reconstructed=reconstructed, dropped=dropped,
    )
    tr.median_interval_s, tr.density = interval_stats(tr.t, reconstructed, cfg)
    return tr


def interval_stats(t: np.ndarray, reconstructed: bool, cfg: dict[str, Any]) -> tuple[float | None, str]:
    """(mediana odstępu raportów w s, gęstość)."""
    med = float(np.median(np.diff(t))) if t.size >= 2 else None
    if reconstructed:
        return med, "reconstructed"
    if med is not None and med <= cfg["trajectory"]["dense_interval_s"]:
        return med, "dense"
    return med, "sparse"


def trajectory_slice(tr: Trajectory, i0: int, i1: int) -> dict[str, np.ndarray]:
    """Widok na punkty i0..i1 (włącznie)."""
    s = slice(i0, i1 + 1)
    return {"t": tr.t[s], "lat": tr.lat[s], "lon": tr.lon[s], "sog": tr.sog[s], "cog": tr.cog[s], "heading": tr.heading[s]}


def from_track_rows(rows: list[list[float]], columns: list[str]) -> list[dict[str, Any]]:
    """
    Wiersze z tracks/*.json (TrackRow z lib/data/contract.ts) -> rekordy AIS.
    Bierzemy tylko to, co AIS rzeczywiście nadał: wiersze z ais_on = 0 (cisza) pomijamy,
    a pozycję raportowaną (ais_lat/ais_lon, gdy różni się od rzeczywistej) stawiamy przed rzeczywistą.
    Kurs dziobu tylko z opcjonalnej kolumny heading_deg (plik silnika z nagrań AIS,
    data/derived/ais_tracks_full.json); format UI (TrackRow) jej nie ma, wtedy heading = brak.
    """
    idx = {c.rstrip("?"): i for i, c in enumerate(columns)}
    i_hdg = idx.get("heading_deg")
    out = []
    for r in rows:
        if r[idx["ais_on"]] == 0:
            continue
        has_ais_pos = len(r) > idx.get("ais_lon", 1 << 30)
        lat = r[idx["ais_lat"]] if has_ais_pos else r[idx["lat"]]
        lon = r[idx["ais_lon"]] if has_ais_pos else r[idx["lon"]]
        hdg = r[i_hdg] if i_hdg is not None and len(r) > i_hdg else None
        out.append({"t": r[idx["t_unix_s"]], "lat": lat, "lon": lon, "sog": r[idx["sog_kn"]], "cog": r[idx["cog_deg"]], "heading": hdg})
    return out
