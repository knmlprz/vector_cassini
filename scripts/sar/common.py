"""
Wspólne narzędzia SAR: dostęp do scen, geokodowanie z GCP, kalibracja sigma0, maski.

Źródło pikseli
--------------
Microsoft Planetary Computer, kolekcja `sentinel-1-grd` (STAC + Cloud-Optimized GeoTIFF).
Te same produkty co IW GRDH w CDSE (identyczne nazwy), ale COG pozwala czytać tylko wycinek nad AOI
przez HTTP range (bez pobierania ok. 1,7 GB sceny). Token SAS jest anonimowy (bez konta).
Kalibracja z pliku annotation/calibration produktu (asset `schema-calibration-vv`).

Geometria
---------
GRD jest w geometrii radaru (wiersz = azymut, kolumna = zasięg) z siatką GCP (lon, lat).
Dla wycinka dopasowujemy wielomian 2. stopnia w obie strony (piksel <-> lon/lat) na GCP z okolicy;
w skali 70 km błąd wynosi pojedyncze metry (raportujemy RMS w wyniku).
"""
from __future__ import annotations

import json
import math
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
CONFIG_DET = ROOT / "config" / "sar_detection.json"
CONFIG_SCENES = ROOT / "config" / "sar_scenes.json"
DERIVED = ROOT / "data" / "derived" / "sar"
PUBLIC = ROOT / "public" / "data"
IMG = ROOT / "docs" / "img"

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1"
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-grd"
COLLECTION = "sentinel-1-grd"
USER_AGENT = "vector-maritime-hackathon/0.1"
SOURCE = "Copernicus Sentinel-1 IW GRDH via Microsoft Planetary Computer (STAC 'sentinel-1-grd', COG)"
LICENSE = "Copernicus Sentinel data, free and open: contains modified Copernicus Sentinel data [2024, 2026]"
EARTH_R = 6371008.8


def log(msg: str) -> None:
    print(f"[sar] {msg}", flush=True)


def load_json(p: Path) -> Any:
    return json.loads(p.read_text(encoding="utf-8"))


def write_json(p: Path, obj: Any, indent: int | None = 1) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, indent=indent, ensure_ascii=False) + "\n", encoding="utf-8")


def haversine_m(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_R * np.arcsin(np.sqrt(np.minimum(1.0, a)))


# ── Planetary Computer ─────────────────────────────────────────
def stac_item(item_id: str) -> dict:
    import requests

    r = requests.get(f"{STAC}/collections/{COLLECTION}/items/{item_id}", headers={"User-Agent": USER_AGENT}, timeout=60)
    r.raise_for_status()
    return r.json()


def stac_search(bbox: list[float], start: str, end: str) -> list[dict]:
    import requests

    body = {"collections": [COLLECTION], "bbox": bbox, "datetime": f"{start}/{end}", "limit": 200}
    r = requests.post(f"{STAC}/search", json=body, headers={"User-Agent": USER_AGENT}, timeout=60)
    r.raise_for_status()
    return r.json().get("features", [])


_TOKEN: str | None = None


def signed(href: str) -> str:
    """Dokleja anonimowy token SAS (ważny ok. 1 h, wystarcza na przebieg skryptu)."""
    global _TOKEN
    import requests

    if _TOKEN is None:
        r = requests.get(SAS, headers={"User-Agent": USER_AGENT}, timeout=60)
        r.raise_for_status()
        _TOKEN = r.json()["token"]
    return f"{href}?{_TOKEN}"


# ── geokodowanie ───────────────────────────────────────────────
def _poly2_terms(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return np.column_stack([np.ones_like(a), a, b, a * a, a * b, b * b])


@dataclass
class Poly2Geo:
    """Wielomiany 2. stopnia: (wiersz, kolumna) pełnej rozdzielczości <-> (lon, lat)."""

    fwd: np.ndarray  # (6, 2): [row, col] -> [lon, lat]
    inv: np.ndarray  # (6, 2): [lon, lat] -> [row, col]
    r0: float
    c0: float
    lon0: float
    lat0: float
    rms_m: float

    @classmethod
    def fit(cls, rows: np.ndarray, cols: np.ndarray, lons: np.ndarray, lats: np.ndarray) -> "Poly2Geo":
        r0, c0, lon0, lat0 = rows.mean(), cols.mean(), lons.mean(), lats.mean()
        A = _poly2_terms((rows - r0) / 1e4, (cols - c0) / 1e4)
        fwd, *_ = np.linalg.lstsq(A, np.column_stack([lons, lats]), rcond=None)
        B = _poly2_terms(lons - lon0, lats - lat0)
        inv, *_ = np.linalg.lstsq(B, np.column_stack([rows, cols]), rcond=None)
        g = cls(fwd, inv, r0, c0, lon0, lat0, 0.0)
        lo, la = g.lonlat(rows, cols)
        g.rms_m = float(np.sqrt(np.mean(haversine_m(lats, lons, la, lo) ** 2)))
        return g

    def lonlat(self, rows, cols):
        rows, cols = np.asarray(rows, float), np.asarray(cols, float)
        t = _poly2_terms(((rows - self.r0) / 1e4).ravel(), ((cols - self.c0) / 1e4).ravel())
        v = t @ self.fwd
        return v[:, 0].reshape(rows.shape), v[:, 1].reshape(rows.shape)

    def rowcol(self, lons, lats):
        lons, lats = np.asarray(lons, float), np.asarray(lats, float)
        t = _poly2_terms((lons - self.lon0).ravel(), (lats - self.lat0).ravel())
        v = t @ self.inv
        return v[:, 0].reshape(lons.shape), v[:, 1].reshape(lons.shape)

    def to_dict(self) -> dict:
        return {"fwd": self.fwd.tolist(), "inv": self.inv.tolist(), "r0": self.r0, "c0": self.c0,
                "lon0": self.lon0, "lat0": self.lat0, "rms_m": self.rms_m}

    @classmethod
    def from_dict(cls, d: dict) -> "Poly2Geo":
        return cls(np.array(d["fwd"]), np.array(d["inv"]), d["r0"], d["c0"], d["lon0"], d["lat0"], d["rms_m"])


# ── kalibracja ─────────────────────────────────────────────────
def parse_calibration(xml_text: str) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """LUT sigmaNought z annotation/calibration: (linie, piksele, wartości[linie, piksele])."""
    root = ET.fromstring(xml_text)
    lines, pixels, vals = [], None, []
    for v in root.iter("calibrationVector"):
        lines.append(int(v.findtext("line")))
        px = np.array(v.findtext("pixel").split(), dtype=float)
        sg = np.array(v.findtext("sigmaNought").split(), dtype=float)
        if pixels is None:
            pixels = px
        elif px.size != pixels.size or not np.allclose(px, pixels):
            sg = np.interp(pixels, px, sg)
        vals.append(sg)
    return np.array(lines, float), pixels, np.vstack(vals)


def sigma0_linear(dn: np.ndarray, rows_full: np.ndarray, cols_full: np.ndarray, cal) -> np.ndarray:
    """sigma0 = DN^2 / A^2, A = LUT sigmaNought interpolowany dwuliniowo na środki pikseli wycinka."""
    from scipy.interpolate import RegularGridInterpolator

    lines, pixels, lut = cal
    f = RegularGridInterpolator((lines, pixels), lut, bounds_error=False, fill_value=None)
    rr, cc = np.meshgrid(rows_full, cols_full, indexing="ij")
    a = f(np.column_stack([rr.ravel(), cc.ravel()])).reshape(rr.shape)
    dn = dn.astype(np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        return (dn * dn) / (a * a)


# ── maski ──────────────────────────────────────────────────────
def rasterize_lonlat(geoms: Iterable[dict], shape: tuple[int, int], to_px) -> np.ndarray:
    """
    Rasteryzuje geometrie GeoJSON (lon/lat) na siatkę wycinka. to_px(lons, lats) -> (wiersz, kolumna)
    w pikselach wycinka (float). Działa dla Polygon/MultiPolygon.
    """
    from rasterio import features
    from shapely.geometry import mapping, shape as shp
    from shapely import transform as stransform

    shapes = []
    for g in geoms:
        if not g:
            continue
        geom = shp(g)
        if geom.is_empty:
            continue

        def f(xy, _to=to_px):
            r, c = _to(xy[:, 0], xy[:, 1])
            return np.column_stack([c, r])  # rasterio: x = kolumna, y = wiersz

        shapes.append((mapping(stransform(geom, f)), 1))
    if not shapes:
        return np.zeros(shape, bool)
    return features.rasterize(shapes, out_shape=shape, fill=0, dtype="uint8", all_touched=True).astype(bool)


def dilate_m(mask: np.ndarray, metres: float, pixel_m: float) -> np.ndarray:
    from scipy import ndimage

    r = int(math.ceil(metres / pixel_m))
    if r <= 0 or not mask.any():
        return mask
    yy, xx = np.mgrid[-r : r + 1, -r : r + 1]
    disk = (yy * yy + xx * xx) <= r * r
    return ndimage.binary_dilation(mask, structure=disk)


def clip_geoms(features: Iterable[dict], bbox: list[float]) -> list[dict]:
    """Geometrie przycięte do bbox (z zapasem), żeby nie transformować całego Bałtyku."""
    from shapely.geometry import box, mapping, shape as shp

    b = box(bbox[0] - 0.05, bbox[1] - 0.05, bbox[2] + 0.05, bbox[3] + 0.05)
    out = []
    for f in features:
        g = shp(f["geometry"]) if "geometry" in f else shp(f)
        if g.is_empty or not g.intersects(b):
            continue
        out.append(mapping(g.intersection(b)))
    return out
