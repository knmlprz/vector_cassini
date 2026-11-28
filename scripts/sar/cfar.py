"""
Czyste funkcje detekcji (bez sieci i plików), żeby dało się je testować na sztucznym morzu.

  - ca_cfar: Cell-Averaging CFAR na intensywności liniowej; tło = średnia w pierścieniu
    (okno tła minus okno ochronne), piksele maskowane (ląd, konstrukcje, brak danych) nie wchodzą do tła.
    Próg z rozkładu gamma o kształcie ENL (wielowejrzeniowa intensywność SAR): T = mu * Q(ENL, 1 - Pfa) / ENL.
  - components: spójne składowe (8-sąsiedztwo), filtr powierzchni, centroid ważony intensywnością,
    szczyt w dB i zgrubna długość (rozpiętość wzdłuż osi głównej).
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy import ndimage
from scipy.special import gammaincinv


def threshold_factor(pfa: float, enl: float) -> float:
    """Mnożnik średniej tła, przy którym P(I > T) = pfa dla intensywności o rozkładzie gamma(ENL)."""
    return float(gammaincinv(enl, 1.0 - pfa) / enl)


def _box_sum(a: np.ndarray, radius: int) -> np.ndarray:
    size = 2 * radius + 1
    return ndimage.uniform_filter(a, size=size, mode="constant", cval=0.0) * (size * size)


def ca_cfar(
    intensity: np.ndarray,
    valid: np.ndarray,
    guard_radius_px: int,
    background_radius_px: int,
    pfa: float,
    enl: float,
    min_background_fraction: float = 0.5,
) -> tuple[np.ndarray, np.ndarray]:
    """Zwraca (maska detekcji, próg). Piksele nieważne nigdy nie są detekcją."""
    if background_radius_px <= guard_radius_px:
        raise ValueError("background_radius_px must exceed guard_radius_px")
    v = valid.astype(np.float64)
    x = np.where(valid, intensity, 0.0).astype(np.float64)
    s = _box_sum(x, background_radius_px) - _box_sum(x, guard_radius_px)
    n = _box_sum(v, background_radius_px) - _box_sum(v, guard_radius_px)
    n_full = (2 * background_radius_px + 1) ** 2 - (2 * guard_radius_px + 1) ** 2
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = s / n
    thr = mean * threshold_factor(pfa, enl)
    enough = n >= min_background_fraction * n_full - 0.5
    det = valid & enough & np.isfinite(thr) & (intensity > thr)
    return det, thr


@dataclass
class Blob:
    row: float
    col: float
    peak_db: float
    area_px: int
    length_px: float


def components(
    det: np.ndarray,
    intensity: np.ndarray,
    min_area_px: int,
    max_area_px: int,
    cluster_dilate_px: int = 1,
    min_peak_db: float | None = None,
) -> list[Blob]:
    """Spójne składowe detekcji. cluster_dilate_px łączy fragmenty jednego kadłuba rozdzielone o 1–2 px."""
    grp = ndimage.binary_dilation(det, iterations=cluster_dilate_px) if cluster_dilate_px > 0 else det
    lab, n = ndimage.label(grp, structure=np.ones((3, 3), bool))
    lab = np.where(det, lab, 0)  # do statystyk tylko piksele, które naprawdę przekroczyły próg
    out: list[Blob] = []
    if n == 0:
        return out
    objs = ndimage.find_objects(lab)
    for k, sl in enumerate(objs, start=1):
        if sl is None:
            continue
        m = lab[sl] == k
        area = int(m.sum())
        if area < min_area_px or area > max_area_px:
            continue
        w = intensity[sl][m]
        peak_db = 10.0 * math.log10(float(w.max()))
        if min_peak_db is not None and peak_db < min_peak_db:
            continue
        rr, cc = np.nonzero(m)
        rr = rr + sl[0].start
        cc = cc + sl[1].start
        r0 = float((rr * w).sum() / w.sum())
        c0 = float((cc * w).sum() / w.sum())
        out.append(Blob(r0, c0, peak_db, area, _major_extent(rr, cc)))
    return out


def _major_extent(rr: np.ndarray, cc: np.ndarray) -> float:
    """Rozpiętość składowej wzdłuż osi głównej (PCA) + 1 px. Zgrubna: echo rozmywa się i bywa ucięte."""
    if rr.size < 2:
        return 1.0
    xy = np.column_stack([cc - cc.mean(), rr - rr.mean()]).astype(float)
    cov = xy.T @ xy / rr.size
    vals, vecs = np.linalg.eigh(cov)
    proj = xy @ vecs[:, -1]
    return float(proj.max() - proj.min() + 1.0)
