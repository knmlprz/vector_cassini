"""
Dopasowanie ech SAR do pozycji AIS (czyste funkcje, bez plików).

Zasady (PROMPT_05, zarys sekcja 4.5):
  - pary (echo, statek) w promieniu tolerancji, sortowane rosnąco po odległości, przypisanie 1:1 (najbliższe pierwsze);
  - statek z niepewnością pozycji >= tolerancji (trasa odtworzona) nie może zostać „potwierdzony”:
    echa w promieniu jego niepewności są tylko kandydatami;
  - echo bez AIS w tolerancji: jeśli jest jeden niedopasowany statek AIS w integrity_max_offset_m
    o zgodnej długości -> kandydat position_integrity_anomaly (do ręcznej weryfikacji),
    inaczej -> echo niedopasowane (karta dark_vessel tylko przy obiekcie i tylko, gdy AIS pokrywa chwilę zdjęcia);
  - statek AIS bez echa: tylko raport (mała jednostka, clutter, maska), nigdy oskarżenie.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .common import haversine_m


@dataclass
class Det:
    det_id: str
    lat: float
    lon: float
    length_m: float | None = None


@dataclass
class Ves:
    vessel_id: str
    lat: float
    lon: float
    uncertainty_m: float = 0.0
    length_m: float | None = None


@dataclass
class MatchResult:
    matched: list[tuple[str, str, float]] = field(default_factory=list)  # (det, vessel, offset_m)
    unmatched_dets: list[str] = field(default_factory=list)
    integrity: list[tuple[str, str, float]] = field(default_factory=list)  # (det, vessel, offset_m)
    unmatched_vessels: list[str] = field(default_factory=list)
    uncertain: list[tuple[str, str, float]] = field(default_factory=list)  # (det, vessel, dist_m): w promieniu niepewności


def _length_ok(a: float | None, b: float | None, ratio: tuple[float, float]) -> bool:
    if not a or not b:
        return True  # brak długości nie wyklucza, ale kandydat i tak wymaga weryfikacji
    r = a / b
    return ratio[0] <= r <= ratio[1]


def match(dets: list[Det], vessels: list[Ves], tolerance_m: float, integrity_max_offset_m: float,
          length_ratio: tuple[float, float] = (0.5, 2.0)) -> MatchResult:
    res = MatchResult()
    if not dets:
        res.unmatched_vessels = [v.vessel_id for v in vessels if v.uncertainty_m < tolerance_m]
        return res
    certain = [v for v in vessels if v.uncertainty_m < tolerance_m]
    loose = [v for v in vessels if v.uncertainty_m >= tolerance_m]
    dl = np.array([d.lat for d in dets]); do = np.array([d.lon for d in dets])

    D = np.full((len(dets), len(certain)), np.inf)
    for j, v in enumerate(certain):
        D[:, j] = haversine_m(dl, do, v.lat, v.lon)
    pairs = sorted((D[i, j], i, j) for i in range(len(dets)) for j in range(len(certain)) if D[i, j] <= tolerance_m)
    used_d, used_v = set(), set()
    for dist, i, j in pairs:
        if i in used_d or j in used_v:
            continue
        used_d.add(i); used_v.add(j)
        res.matched.append((dets[i].det_id, certain[j].vessel_id, float(dist)))

    # przesunięcie poza tolerancją: jedno echo <-> jeden statek bez echa, najbliższe pierwsze
    free_v = [j for j in range(len(certain)) if j not in used_v]
    cand = sorted(
        (D[i, j], i, j) for i in range(len(dets)) if i not in used_d for j in free_v
        if tolerance_m < D[i, j] <= integrity_max_offset_m and _length_ok(dets[i].length_m, certain[j].length_m, length_ratio)
    )
    for dist, i, j in cand:
        if i in used_d or j in used_v:
            continue
        used_d.add(i); used_v.add(j)
        res.integrity.append((dets[i].det_id, certain[j].vessel_id, float(dist)))

    res.unmatched_dets = [dets[i].det_id for i in range(len(dets)) if i not in used_d]
    res.unmatched_vessels = [certain[j].vessel_id for j in range(len(certain)) if j not in used_v]
    for v in loose:
        d = haversine_m(dl, do, v.lat, v.lon)
        for i in np.nonzero(d <= v.uncertainty_m)[0]:
            res.uncertain.append((dets[i].det_id, v.vessel_id, float(d[i])))
    return res
