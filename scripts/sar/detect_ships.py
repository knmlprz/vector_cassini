#!/usr/bin/env python3
"""
Faza 2: detekcja ech statków na Sentinel-1 IW GRDH (VV) dla scen z config/sar_scenes.json.

Kroki na scenę:
  1. odczyt wycinka nad subset_bbox z COG (Planetary Computer), decymacja do ok. 20 m (overview, uśrednianie);
  2. kalibracja sigma0 = DN^2 / A^2 (LUT z annotation/calibration), dB tylko do podglądu i progu min_peak_db;
     bez usuwania szumu termicznego (CA-CFAR porównuje z lokalnym tłem, więc stały szum przesuwa tylko tło);
  3. maska: ląd z Natural Earth (public/basemap/land.geojson) poszerzony o coast_buffer_m w morze,
     konstrukcje stałe z traps.geojson (farmy wiatrowe, platformy) + structure_buffer_m, brak danych, poza bbox;
  4. CA-CFAR (config/sar_detection.json), spójne składowe, min. powierzchnia, centroid, szczyt, zgrubna długość;
     klatka sąsiednia tego samego przelotu (exclude_footprints) ma zamaskowany obrys klatki głównej;
  5. zapis: data/derived/sar/<scena>.detections.json + .mask.npz + .db8.npz (dla match_ais.py: maski i obraz
     do wycinków na kartach), podgląd docs/img/sar_<scena>.png.

Pobieramy tylko wycinek (HTTP range), nigdy całą scenę. Bez konta (anonimowy token SAS).
    python3 -P scripts/sar/detect_ships.py [--scene ID]
"""
from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sar.cfar import ca_cfar, components  # noqa: E402
from sar.common import (  # noqa: E402
    CONFIG_DET, CONFIG_SCENES, DERIVED, IMG, LICENSE, ROOT, SOURCE, Poly2Geo, clip_geoms, dilate_m, haversine_m,
    load_json, log, parse_calibration, rasterize_lonlat, sigma0_linear, signed, stac_item, write_json,
)

GDAL_ENV = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
            "GDAL_HTTP_MAX_RETRY": "3", "GDAL_HTTP_RETRY_DELAY": "2"}


def bbox_ring(b: list[float], n: int = 20) -> tuple[np.ndarray, np.ndarray]:
    t = np.linspace(0, 1, n)
    lon = np.concatenate([b[0] + (b[2] - b[0]) * t, np.full(n, b[2]), b[2] - (b[2] - b[0]) * t, np.full(n, b[0])])
    lat = np.concatenate([np.full(n, b[1]), b[1] + (b[3] - b[1]) * t, np.full(n, b[3]), b[3] - (b[3] - b[1]) * t])
    return lon, lat


def read_subset(item: dict, bbox: list[float], dec: int, pol: str):
    import rasterio
    import requests
    from rasterio.enums import Resampling
    from rasterio.windows import Window

    with rasterio.Env(**GDAL_ENV):
        with rasterio.open(signed(item["assets"][pol]["href"])) as ds:
            gcps, _ = ds.gcps
            g_r = np.array([g.row for g in gcps]); g_c = np.array([g.col for g in gcps])
            g_lon = np.array([g.x for g in gcps]); g_lat = np.array([g.y for g in gcps])
            near = ((g_lon > bbox[0] - 0.6) & (g_lon < bbox[2] + 0.6) & (g_lat > bbox[1] - 0.4) & (g_lat < bbox[3] + 0.4))
            if near.sum() < 12:
                near = np.ones_like(near)
            geo = Poly2Geo.fit(g_r[near], g_c[near], g_lon[near], g_lat[near])
            lon, lat = bbox_ring(bbox)
            rr, cc = geo.rowcol(lon, lat)
            r0 = int(max(0, np.floor(rr.min()))); r1 = int(min(ds.height, np.ceil(rr.max())))
            c0 = int(max(0, np.floor(cc.min()))); c1 = int(min(ds.width, np.ceil(cc.max())))
            if r1 <= r0 or c1 <= c0:
                raise RuntimeError("subset outside the scene")
            h, w = (r1 - r0) // dec, (c1 - c0) // dec
            win = Window(c0, r0, w * dec, h * dec)
            dn = ds.read(1, window=win, out_shape=(h, w), resampling=Resampling.average)
    cal_xml = requests.get(signed(item["assets"][f"schema-calibration-{pol}"]["href"]), timeout=120).text
    return dn, geo, (r0, c0), cal_xml


def dtm_land(lon: np.ndarray, lat: np.ndarray, above_m: float) -> np.ndarray:
    """Ląd/płycizna z EMODnet DTM (pliki z fetch_seabed_data.py); brak pliku = brak wkładu (zostaje Natural Earth)."""
    import rasterio

    out = np.zeros(lon.shape, bool)
    for p in sorted((ROOT / "data" / "derived").glob("dtm_*.tif")):
        with rasterio.open(p) as ds:
            b = ds.bounds
            inside = (lon >= b.left) & (lon < b.right) & (lat > b.bottom) & (lat <= b.top)
            if not inside.any():
                continue
            a = ds.read(1)
            inv = ~ds.transform
            c, r = inv * (lon[inside], lat[inside])
            r = np.clip(r.astype(int), 0, ds.height - 1); c = np.clip(c.astype(int), 0, ds.width - 1)
            v = a[r, c]
            out[inside] |= np.isfinite(v) & (v > above_m)
    return out


def quicklook(path: Path, db: np.ndarray, land: np.ndarray, struct: np.ndarray, outside: np.ndarray,
              blobs_rc: list[tuple[float, float]], refs: list[tuple[float, float, float | None, str]],
              title: str, pixel_m: float, max_px: int = 1100) -> None:
    from PIL import Image, ImageDraw

    step = max(1, int(np.ceil(max(db.shape) / max_px)))
    d = db[::step, ::step]
    g = np.clip((d + 25.0) / 25.0, 0, 1)  # -25..0 dB
    g = np.nan_to_num(g, nan=0.0)
    rgb = np.stack([g, g, g], -1) * 255
    L = land[::step, ::step]; S = struct[::step, ::step]; O = outside[::step, ::step]
    rgb[L] = rgb[L] * 0.35 + np.array([40, 70, 40]) * 0.65
    rgb[S] = rgb[S] * 0.4 + np.array([60, 60, 160]) * 0.6
    rgb[O] = rgb[O] * 0.25
    im = Image.fromarray(rgb.astype(np.uint8))
    head = 34
    canvas = Image.new("RGB", (im.width, im.height + head), (15, 23, 42))
    canvas.paste(im, (0, head))
    dr = ImageDraw.Draw(canvas)
    for r, c in blobs_rc:
        y, x = r / step + head, c / step
        dr.ellipse([x - 6, y - 6, x + 6, y + 6], outline=(255, 64, 64), width=2)
    for r, c, rad_m, label in refs:
        y, x = r / step + head, c / step
        if rad_m:
            rp = rad_m / pixel_m / step
            dr.ellipse([x - rp, y - rp, x + rp, y + rp], outline=(250, 204, 21), width=2)
        dr.line([x - 9, y, x + 9, y], fill=(250, 204, 21), width=2)
        dr.line([x, y - 9, x, y + 9], fill=(250, 204, 21), width=2)
        dr.text((x + 10, y + 4), label, fill=(250, 204, 21))
    dr.text((6, 4), title, fill=(226, 232, 240))
    dr.text((6, 18), f"red = CFAR detections ({len(blobs_rc)}), green = land + coast buffer, blue = fixed structures, "
                     f"dark = outside subset/scene. Radar geometry, ~{pixel_m:.0f} m px. Contains modified Copernicus Sentinel data.",
            fill=(148, 163, 184))
    path.parent.mkdir(parents=True, exist_ok=True)
    # paleta 128 kolorów: podgląd w docs/ ma być lekki (kilkaset kB), nie analityczny
    canvas.quantize(colors=128, method=Image.Quantize.MEDIANCUT).save(path, optimize=True)


def process(scene: dict, cfg: dict) -> dict:
    t_start = time.time()
    rd, mk, cf = cfg["read"], cfg["mask"], cfg["cfar"]
    dec, pol = int(rd["decimation"]), rd["polarisation"]
    bbox = scene["subset_bbox"]
    item = stac_item(scene["item_id"])
    dn, geo, (r0, c0), cal_xml = read_subset(item, bbox, dec, pol)
    h, w = dn.shape
    log(f"{scene['id']}: subset {w}x{h} px (decimation {dec}), GCP fit RMS {geo.rms_m:.1f} m")

    rows_full = r0 + (np.arange(h) + 0.5) * dec - 0.5
    cols_full = c0 + (np.arange(w) + 0.5) * dec - 0.5
    sig = sigma0_linear(dn, rows_full, cols_full, parse_calibration(cal_xml)).astype(np.float32)

    def to_px(lons, lats):
        r, c = geo.rowcol(lons, lats)
        return (r - r0) / dec, (c - c0) / dec

    # rozmiar piksela w metrach (środek wycinka)
    rc, cc_ = h // 2, w // 2
    lo, la = geo.lonlat(rows_full[[rc, rc, rc + 1]], cols_full[[cc_, cc_ + 1, cc_]])
    px_az = float(haversine_m(la[0], lo[0], la[2], lo[2])); px_rg = float(haversine_m(la[0], lo[0], la[1], lo[1]))
    pixel_m = (px_az + px_rg) / 2

    # długość/szerokość geogr. całej siatki (do maski bbox i obrysu)
    RR, CC = np.meshgrid(rows_full, cols_full, indexing="ij")
    LON, LAT = geo.lonlat(RR, CC)
    del RR, CC
    outside = ~((LON >= bbox[0]) & (LON <= bbox[2]) & (LAT >= bbox[1]) & (LAT <= bbox[3]))
    nodata = (dn == 0) | ~np.isfinite(sig)

    land_feats = load_json(ROOT / "public" / "basemap" / "land.geojson")["features"]
    land = rasterize_lonlat(clip_geoms(land_feats, bbox), (h, w), to_px)
    land |= dtm_land(LON, LAT, mk["dtm_land_above_m"])
    land_buf = dilate_m(land, mk["coast_buffer_m"], pixel_m)
    traps = load_json(ROOT / "public" / "data" / "traps.geojson")["features"]
    st_feats = [f for f in traps if f["properties"]["trap_type"] in set(mk["structure_trap_types"])]
    struct = dilate_m(rasterize_lonlat(clip_geoms(st_feats, bbox), (h, w), to_px), mk["structure_buffer_m"], pixel_m)

    # klatka sąsiednia przelotu: obszar klatki głównej już obserwowany (każde echo raz)
    covered = np.zeros((h, w), bool)
    if scene.get("exclude_footprints"):
        covered = rasterize_lonlat(clip_geoms(scene["exclude_footprints"], bbox), (h, w), to_px)
    valid = ~(nodata | land_buf | struct | outside | covered)
    det, _thr = ca_cfar(sig, valid, cf["guard_radius_px"], cf["background_radius_px"], cf["pfa"], cf["enl"],
                        cf["min_background_fraction"])
    blobs = components(det, sig, cf["min_area_px"], cf["max_area_px"], cf["cluster_dilate_px"], cf["min_peak_db"])
    sea_db = 10 * np.log10(np.median(sig[valid])) if valid.any() else None

    dets = []
    for k, b in enumerate(blobs):
        rf = r0 + (b.row + 0.5) * dec - 0.5
        cf_ = c0 + (b.col + 0.5) * dec - 0.5
        lon_, lat_ = geo.lonlat(np.array([rf]), np.array([cf_]))
        dets.append({
            "id": f"{scene['id']}#{k + 1:03d}", "lat": round(float(lat_[0]), 5), "lon": round(float(lon_[0]), 5),
            "peak_db": round(b.peak_db, 1), "area_px": b.area_px,
            "length_m_rough": round(b.length_px * pixel_m), "length_flag": "rough",
            "px": [round(b.row, 1), round(b.col, 1)],
        })

    refs = []
    if scene.get("reference"):
        ref = scene["reference"]
        rr_, cc2 = to_px(np.array([ref["lon"]]), np.array([ref["lat"]]))
        refs.append((float(rr_[0]), float(cc2[0]), ref.get("uncertainty_m"), f"{ref['vessel_id']} (reconstructed)"))
    img = IMG / f"sar_{scene['id']}.png"
    db = 10 * np.log10(np.maximum(sig, 1e-6))
    quicklook(img, db, land_buf, struct, outside | nodata | covered,
              [(b.row, b.col) for b in blobs], refs,
              f"{item['id']}  {scene['t_utc']}  VV sigma0", pixel_m)

    DERIVED.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(DERIVED / f"{scene['id']}.mask.npz", valid=valid, land=land_buf, struct=struct)
    # obraz do wycinków na kartach (match_ais.py): dB -25..+5 -> 0..255, brak danych = 0
    db8 = np.clip((np.nan_to_num(db, nan=-25.0) + 25.0) / 30.0 * 255, 0, 255).astype(np.uint8)
    db8[nodata] = 0
    np.savez_compressed(DERIVED / f"{scene['id']}.db8.npz", db8=db8)
    out = {
        "scene_id": scene["id"], "item_id": item["id"], "window_id": scene["window_id"], "kind": scene["kind"],
        "t_utc": scene["t_utc"],
        "platform": item["properties"].get("platform"), "orbit_state": item["properties"].get("sat:orbit_state"),
        "footprint": item["geometry"], "subset_bbox": bbox, "polarisation": pol.upper(),
        "pixel_m": round(pixel_m, 1), "subset_px": [w, h], "window_full_px": {"row0": r0, "col0": c0, "decimation": dec},
        "geo": geo.to_dict(),
        "valid_fraction": round(float(valid.mean()), 3), "masked_land_fraction": round(float(land_buf.mean()), 3),
        "masked_structure_px": int(struct.sum()),
        "primary_scene_id": scene.get("primary_scene_id"),
        "masked_primary_frame_fraction": round(float(covered.mean()), 3), "sea_median_db": round(float(sea_db), 1) if sea_db is not None else None,
        "n_detections": len(dets), "detections": dets, "quicklook": str(img.relative_to(ROOT)),
        "source": SOURCE, "license": LICENSE,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "runtime_s": round(time.time() - t_start, 1),
    }
    write_json(DERIVED / f"{scene['id']}.detections.json", out)
    log(f"{scene['id']}: {len(dets)} detections, valid {out['valid_fraction']:.0%}, sea median {out['sea_median_db']} dB, "
        f"{out['runtime_s']} s -> {img.relative_to(ROOT)}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--scene", help="only this scene id from config/sar_scenes.json")
    a = ap.parse_args()
    cfg = load_json(CONFIG_DET)
    scenes = load_json(CONFIG_SCENES)["scenes"]
    if a.scene:
        scenes = [s for s in scenes if s["id"] == a.scene]
    for s in scenes:
        process(s, cfg)
    return 0


if __name__ == "__main__":
    sys.exit(main())
