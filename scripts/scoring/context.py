"""
Kontekst każdego punktu śladu:
  - odległość do najbliższego kabla/rurociągu i jego id (asset_id z rejestru albo id linii),
  - głębokość z EMODnet DTM (data/derived/dtm_*.tif; brak pliku = głębokość nieznana),
  - odległość do najbliższej pułapki zerującej (0 = w środku) i jej typ,
  - stan morza (Hs) z sea_state.json dla chwili i miejsca epizodu.

Odległości liczymy w ETRS89-LAEA (EPSG:3035), rzucie równopowierzchniowym dla Europy:
w skali Bałtyku błąd odległości to ułamek procenta, czyli dużo mniej niż niepewność tras kabli.
Geometrie trzymamy w STRtree (shapely 2), punkty przetwarzamy wektorowo per statek.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import shape

LAEA = "EPSG:3035"
_TO_LAEA = Transformer.from_crs("EPSG:4326", LAEA, always_xy=True)


def _project(geom):
    return shapely.transform(geom, lambda xy: np.column_stack(_TO_LAEA.transform(xy[:, 0], xy[:, 1])))


def project_points(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    x, y = _TO_LAEA.transform(lon, lat)
    return shapely.points(np.asarray(x), np.asarray(y))


DepthFn = Callable[[np.ndarray, np.ndarray], np.ndarray]


class RasterDepth:
    """Głębokość (m, dodatnia w dół) z DTM EMODnet; wartości >= 0 (ląd, linia brzegu) -> 0 m."""

    def __init__(self, paths: Sequence[Path]):
        import rasterio  # tylko gdy są rastry

        self._ds = [rasterio.open(p) for p in paths if Path(p).exists()]

    @property
    def available(self) -> bool:
        return bool(self._ds)

    def __call__(self, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
        out = np.full(lat.shape, np.nan)
        todo = np.ones(lat.shape, dtype=bool)
        for ds in self._ds:
            b = ds.bounds
            m = todo & (lon >= b.left) & (lon < b.right) & (lat > b.bottom) & (lat <= b.top)
            if not m.any():
                continue
            vals = np.array([v[0] for v in ds.sample(zip(lon[m], lat[m]))], dtype=float)
            if ds.nodata is not None:
                vals[vals == ds.nodata] = np.nan
            out[m] = np.where(np.isnan(vals), np.nan, np.maximum(0.0, -vals))
            todo &= ~m | np.isnan(out)
        return out

    def close(self) -> None:
        for ds in self._ds:
            ds.close()


class SeaState:
    """Hs z sea_state.json: szereg godzinowy dla AOI okna, statystyka i maksymalne opóźnienie z configu."""

    def __init__(self, doc: dict[str, Any] | None, cfg: dict[str, Any]):
        hc = cfg["heading_divergence"]
        self.stat = hc["sea_state_stat"]
        self.max_lag_s = hc["sea_state_max_lag_h"] * 3600
        self.windows = []
        for w in (doc or {}).get("windows", []):
            ts = np.array([_iso(s["t"]) for s in w["series"]], dtype=float)
            hs = np.array([np.nan if s.get(self.stat) is None else s[self.stat] for s in w["series"]], dtype=float)
            self.windows.append((w["aoi"], _iso(w["start_utc"]), _iso(w["end_utc"]), ts, hs))

    def hs_at(self, t: float, lat: float, lon: float) -> float | None:
        for (x0, y0, x1, y1), a, b, ts, hs in self.windows:
            if not (a <= t <= b and x0 <= lon <= x1 and y0 <= lat <= y1) or ts.size == 0:
                continue
            i = int(np.argmin(np.abs(ts - t)))
            if abs(ts[i] - t) <= self.max_lag_s and not math.isnan(hs[i]):
                return float(hs[i])
        return None


def _iso(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


@dataclass
class PointContext:
    """Kontekst punktów jednego śladu. asset_* = najbliższy obiekt (bez limitu odległości);
    near = dla każdego obiektu w promieniu buffer_m: odległość każdego punktu (inf poza buforem)."""

    asset_id: list[str | None]
    asset_dist_m: np.ndarray
    depth_m: np.ndarray
    trap_dist_m: np.ndarray
    trap_type: list[str | None]
    near: dict[str, np.ndarray] = field(default_factory=dict)


class Context:
    """
    assets: lista (asset_id, nazwa, geometria GeoJSON w WGS84),
    traps: lista (trap_id, trap_type, geometria GeoJSON) — tylko typy zerujące z configu,
    depth: funkcja (lat, lon) -> głębokość m albo NaN; sea: SeaState albo None.
    """

    def __init__(
        self,
        assets: Iterable[tuple[str, str | None, dict]],
        traps: Iterable[tuple[str, str, dict]],
        depth: DepthFn | None = None,
        sea: SeaState | None = None,
        registry_ids: Iterable[str] = (),
    ):
        a = [(i, n, _project(shape(g))) for i, n, g in assets if g]
        self.asset_ids = [x[0] for x in a]
        self.asset_names = {x[0]: x[1] for x in a}
        self._asset_geoms = np.array([x[2] for x in a], dtype=object)
        self._asset_tree = shapely.STRtree(self._asset_geoms) if a else None
        t = [(i, ty, _project(shape(g))) for i, ty, g in traps if g]
        self.trap_types = [x[1] for x in t]
        self._trap_tree = shapely.STRtree([x[2] for x in t]) if t else None
        self.depth = depth
        self.sea = sea
        # obiekty z rejestru config/assets.json (przy remisie wyników epizodów wygrywa obiekt z rejestru)
        self.registry_ids = set(registry_ids)

    @classmethod
    def from_files(cls, data_dir: Path, cfg: dict[str, Any], dtm_paths: Sequence[Path]) -> "Context":
        cables = json.loads((data_dir / "cables.geojson").read_text(encoding="utf-8"))
        names: dict[str, str] = {}
        ap = data_dir / "assets.json"
        if ap.exists():
            names = {x["id"]: x["name"] for x in json.loads(ap.read_text(encoding="utf-8"))["assets"]}
        assets = []
        for f in cables["features"]:
            p = f["properties"]
            aid = p.get("asset_id") or p["id"]
            assets.append((aid, names.get(aid) or p.get("name"), f["geometry"]))
        zeroing = set(cfg["traps"]["zeroing_types"])
        traps = []
        tp = data_dir / "traps.geojson"
        if tp.exists():
            for f in json.loads(tp.read_text(encoding="utf-8"))["features"]:
                if f["properties"]["trap_type"] in zeroing:
                    traps.append((f["properties"]["id"], f["properties"]["trap_type"], f["geometry"]))
        depth = RasterDepth(dtm_paths)
        sp = data_dir / "sea_state.json"
        sea = SeaState(json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else None, cfg)
        return cls(assets, traps, depth if depth.available else None, sea, registry_ids=names.keys())

    def points(self, lat: np.ndarray, lon: np.ndarray, buffer_m: float | None = None) -> PointContext:
        n = lat.size
        pts = project_points(lat, lon)
        a_id: list[str | None] = [None] * n
        a_d = np.full(n, np.inf)
        if self._asset_tree is not None and n:
            (src, idx), d = self._asset_tree.query_nearest(pts, return_distance=True, all_matches=False)
            a_d[src] = d
            for s, i in zip(src, idx):
                a_id[s] = self.asset_ids[i]
        t_ty: list[str | None] = [None] * n
        t_d = np.full(n, np.inf)
        if self._trap_tree is not None and n:
            (src, idx), d = self._trap_tree.query_nearest(pts, return_distance=True, all_matches=False)
            t_d[src] = d
            for s, i in zip(src, idx):
                t_ty[s] = self.trap_types[i]
        near: dict[str, np.ndarray] = {}
        if buffer_m is not None and self._asset_tree is not None and n:
            # wszystkie pary (punkt, linia) w promieniu bufora; linie jednego obiektu łączymy minimum
            src, idx = self._asset_tree.query(pts, predicate="dwithin", distance=buffer_m)
            d = shapely.distance(pts[src], self._asset_geoms[idx])
            for s_, i_, d_ in zip(src, idx, d):
                arr = near.setdefault(self.asset_ids[i_], np.full(n, np.inf))
                if d_ < arr[s_]:
                    arr[s_] = d_
        depth = self.depth(lat, lon) if self.depth is not None else np.full(n, np.nan)
        return PointContext(a_id, a_d, depth, t_d, t_ty, near)
