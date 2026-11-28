#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: kontrole rozsądku tras odtworzonych (benchmarki).

Dla każdego benchmarku z public/data/tracks/benchmarks.json:
  1. czy ślad przecina linię uszkodzonego obiektu z cables.geojson (albo wchodzi w bufor
     asset_buffer_m) i w jakiej odległości czasowej od czasu awarii ze źródeł;
  2. odległość śladu od miejsca awarii opisanego w źródłach (fault_ref) w chwili awarii;
  3. prędkości z odcinków między waypointami; flaga powyżej sog_flag_kn;
  4. rysunek docs/img/benchmark_<id>.png: ślad, waypointy z promieniem niepewności, kable,
     głębokość EMODnet z cache (data/cache/bathy/tiles), jeśli jest.

Uwaga: część waypointów wyprowadzono z samego zdania „statek przeciął kabel o T”, więc
kontrola 1 sprawdza spójność rekonstrukcji z geometrią, a nie jest niezależnym dowodem.

Wynik: docs/benchmarks/sanity.json i tabela na stdout. Kod wyjścia 0 także przy flagach
(to raport, nie bramka). Rysunki wymagają Pillow; głębokość wymaga rasterio (opcjonalnie).
    python3 scripts/benchmarks/check_tracks.py [--no-plots]
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))

from geo import crossing_check, fmt_utc, haversine_m, parse_utc, segment_speeds_kn, time_at_nearest  # noqa: E402

DATA = ROOT / "public" / "data"
TRACKS = DATA / "tracks" / "benchmarks.json"
CABLES = DATA / "cables.geojson"
CFG = ROOT / "config" / "benchmarks" / "build.json"
BATHY_TILES = ROOT / "data" / "cache" / "bathy" / "tiles"
OUT_JSON = ROOT / "docs" / "benchmarks" / "sanity.json"
IMG_DIR = ROOT / "docs" / "img"


def load_lines(cables: dict, asset_id: str | None, line_id: str | None) -> tuple[list, list[str]]:
    lines, ids = [], []
    for f in cables["features"]:
        p, g = f["properties"], f["geometry"]
        if not g:
            continue
        if (asset_id and p.get("asset_id") == asset_id) or (line_id and p.get("id") == line_id):
            ids.append(p["id"])
            lines += [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
    return lines, ids


def track_points(rows: list[list], meta: dict) -> list[dict]:
    return [{"t": r[0], "lat": r[1], "lon": r[2], "sog_kn": r[3], "uncertainty_m": u}
            for r, u in zip(rows, meta["uncertainty_m"])]


def position_at(points: list[dict], t: float) -> dict | None:
    """Punkt śladu najbliższy w czasie (siatka co step_s), None poza zakresem śladu."""
    if t < points[0]["t"] or t > points[-1]["t"]:
        return None
    return min(points, key=lambda p: abs(p["t"] - t))


def check_one(bid: str, rows: list, meta: dict, cables: dict, cfg: dict) -> dict:
    pts = track_points(rows, meta)
    res = {"id": bid, "waypoints": len(meta["waypoints"]), "points": len(rows),
           "start_utc": fmt_utc(pts[0]["t"]), "end_utc": fmt_utc(pts[-1]["t"]),
           "duration_h": round((pts[-1]["t"] - pts[0]["t"]) / 3600, 2), "assets": [], "speed": {}}
    for d in meta["damaged"]:
        lines, ids = load_lines(cables, d.get("asset_id"), d.get("line_id"))
        t_fail = parse_utc(d["failure_utc"]).timestamp()
        a = {"asset_id": d.get("asset_id"), "line_id": d.get("line_id"), "line_ids": ids,
             "failure_utc": d["failure_utc"]}
        if not lines:
            a["status"] = "NO_GEOMETRY"
        else:
            c = crossing_check(pts, lines, cfg["asset_buffer_m"])
            a["crossings_utc"] = [fmt_utc(t) for t in c["crossings"]]
            a["first_in_buffer_utc"] = fmt_utc(c["first_in_buffer"]) if c["first_in_buffer"] else None
            a["min_dist_km"] = round(c["min_dist_m"] / 1000, 2)
            a["t_min_dist_utc"] = fmt_utc(c["t_min_dist"])
            ref_t = c["crossings"][0] if c["crossings"] else (c["first_in_buffer"] or c["t_min_dist"])
            a["offset_vs_failure_min"] = round((ref_t - t_fail) / 60, 1)
            a["status"] = "CROSSES" if c["crossings"] else ("IN_BUFFER" if c["first_in_buffer"] else "MISSES")
            # waypoint postawiony na linii obiektu = zgodność z konstrukcji, nie niezależny dowód
            wp_pts = [{"t": parse_utc(w["t"]).timestamp(), "lat": w["lat"], "lon": w["lon"]} for w in meta["waypoints"]]
            on_line = [i for i, wp in enumerate(wp_pts)
                       if (crossing_check([wp], lines, cfg["asset_buffer_m"])["min_dist_m"] or 0) <= 100]
            a["waypoints_on_line"] = on_line
            a["by_construction"] = bool(on_line)
        fr = d.get("fault_ref")
        if fr:
            p = position_at(pts, t_fail)
            a["fault_ref"] = fr
            t_near, d_near = time_at_nearest(pts, fr["lat"], fr["lon"])
            a["track_min_dist_to_fault_ref_km"] = round(d_near / 1000, 2)
            a["t_nearest_fault_ref_utc"] = fmt_utc(t_near)
            a["nearest_fault_ref_offset_vs_failure_min"] = round((t_near - t_fail) / 60, 1)
            if p:
                dist = haversine_m(p["lat"], p["lon"], fr["lat"], fr["lon"])
                a["track_to_fault_ref_at_failure_km"] = round(dist / 1000, 2)
                a["within_combined_uncertainty"] = dist <= fr["uncertainty_m"] + p["uncertainty_m"]
            else:
                a["track_to_fault_ref_at_failure_km"] = None
                a["note"] = "failure time outside the reconstructed track"
        res["assets"].append(a)
    sp = segment_speeds_kn(meta["waypoints"])
    res["speed"] = {"segments_kn": [round(s, 2) for s in sp], "max_kn": round(max(sp), 2),
                    "flag_over_kn": cfg["sog_flag_kn"], "flagged": [i for i, s in enumerate(sp) if s > cfg["sog_flag_kn"]]}
    return res


# ── rysunek (Pillow; głębokość z cache przez rasterio, jeśli dostępne) ──────
def bathy_grid(lon0, lat0, lon1, lat1, max_px=900):
    try:
        import numpy as np
        import rasterio
        from rasterio.merge import merge
    except ImportError:
        return None
    tiles = [p for p in sorted(BATHY_TILES.glob("dtm_*.tif"))
             if (lambda x, y: x + 1 > lon0 and x < lon1 and y + 1 > lat0 and y < lat1)(
                 int(p.stem.split("_")[1]), int(p.stem.split("_")[2]))]
    if not tiles:
        return None
    srcs = [rasterio.open(p) for p in tiles]
    try:
        arr, tr = merge(srcs, bounds=(lon0, lat0, lon1, lat1), nodata=np.nan)
    finally:
        for s in srcs:
            s.close()
    a = arr[0]
    step = max(1, int(max(a.shape) / max_px))
    return a[::step, ::step], (lon0, lat0, lon1, lat1)


def plot(bid: str, rows: list, meta: dict, res: dict, cables: dict, out: Path) -> None:
    from PIL import Image, ImageDraw, ImageFont

    pts = [(r[2], r[1]) for r in rows]
    extra = [(w["lon"], w["lat"]) for w in meta["waypoints"]] + \
            [(d["fault_ref"]["lon"], d["fault_ref"]["lat"]) for d in meta["damaged"] if d.get("fault_ref")]
    lons = [p[0] for p in pts + extra]
    lats = [p[1] for p in pts + extra]
    pad_lat = max(0.25, (max(lats) - min(lats)) * 0.25)
    lat0, lat1 = min(lats) - pad_lat, max(lats) + pad_lat
    k = math.cos(math.radians((lat0 + lat1) / 2))
    pad_lon = max(0.25 / k, (max(lons) - min(lons)) * 0.25)
    lon0, lon1 = min(lons) - pad_lon, max(lons) + pad_lon
    W = 1400
    H = int(W * (lat1 - lat0) / ((lon1 - lon0) * k))
    H = max(500, min(H, 1400))
    # dopasuj zasięg do proporcji obrazu, żeby nie zniekształcać skali
    span_lon = (lat1 - lat0) / k * W / H
    cx = (lon0 + lon1) / 2
    lon0, lon1 = cx - span_lon / 2, cx + span_lon / 2

    def xy(lon, lat):
        return ((lon - lon0) / (lon1 - lon0) * W, (lat1 - lat) / (lat1 - lat0) * H)

    img = Image.new("RGB", (W, H), (232, 232, 228))
    g = bathy_grid(lon0, lat0, lon1, lat1)
    if g is not None:
        import numpy as np
        a, _ = g
        depth = np.where(a < 0, -a, np.nan)
        t = np.clip(np.nan_to_num(depth, nan=-1) / 200.0, 0, 1)
        rgb = np.stack([200 - 150 * t, 225 - 140 * t, 245 - 90 * t], axis=-1)
        rgb[a >= 0] = (232, 232, 228)          # ląd
        rgb[np.isnan(a)] = (250, 250, 250)     # brak kafla w cache
        bimg = Image.fromarray(rgb.astype("uint8"), "RGB").resize((W, H), Image.BILINEAR)
        img.paste(bimg)
    d = ImageDraw.Draw(img, "RGBA")
    try:
        font = ImageFont.load_default(size=16)
        small = ImageFont.load_default(size=13)
    except TypeError:
        font = small = ImageFont.load_default()

    damaged_assets = {x.get("asset_id") for x in meta["damaged"] if x.get("asset_id")}
    damaged_lines = {x.get("line_id") for x in meta["damaged"] if x.get("line_id")}
    for f in cables["features"]:
        p, geom = f["properties"], f["geometry"]
        if not geom:
            continue
        ls = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
        hot = p.get("asset_id") in damaged_assets or p.get("id") in damaged_lines
        col = (214, 69, 30, 255) if hot else ((90, 90, 90, 150) if p["kind"] != "pipeline" else (120, 70, 140, 150))
        for l in ls:
            if not any(lon0 <= x <= lon1 and lat0 <= y <= lat1 for x, y in l):
                continue
            d.line([xy(x, y) for x, y in l], fill=col, width=4 if hot else 1)
        if hot:
            mid = ls[0][len(ls[0]) // 2]
            if lon0 <= mid[0] <= lon1 and lat0 <= mid[1] <= lat1:
                d.text(xy(*mid), p["name"] or p["id"], fill=(160, 40, 10), font=small)

    # promienie niepewności waypointów
    m_per_deg_lat = 111_195.0
    for w in meta["waypoints"]:
        x, y = xy(w["lon"], w["lat"])
        ry = w["uncertainty_m"] / m_per_deg_lat / (lat1 - lat0) * H
        rx = ry  # proporcje obrazu dopasowane do skali, więc okrąg
        d.ellipse([x - rx, y - ry, x + rx, y + ry], outline=(20, 60, 160, 200), fill=(20, 60, 160, 30), width=2)
    for fr in [x["fault_ref"] for x in meta["damaged"] if x.get("fault_ref")]:
        x, y = xy(fr["lon"], fr["lat"])
        d.line([(x - 9, y - 9), (x + 9, y + 9)], fill=(214, 69, 30), width=3)
        d.line([(x - 9, y + 9), (x + 9, y - 9)], fill=(214, 69, 30), width=3)

    # ślad: linia ciągła z AIS, przerywana bez AIS
    for r0, r1 in zip(rows, rows[1:]):
        col = (10, 20, 60, 255) if r0[5] else (10, 20, 60, 110)
        if r0[5] or (r0[0] // 600) % 2 == 0:
            d.line([xy(r0[2], r0[1]), xy(r1[2], r1[1])], fill=col, width=3)
    for i, w in enumerate(meta["waypoints"]):
        x, y = xy(w["lon"], w["lat"])
        d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=(255, 255, 255), outline=(10, 20, 60), width=3)
        label = f"WP{i + 1} {w['t'][5:16].replace('T', ' ')}Z"
        if w.get("sog_kn") is not None:
            label += f" · {w['sog_kn']} kn (sourced)"
        d.text((x + 10, y - 8), label, fill=(10, 20, 60), font=font)

    # domyślny font Pillow nie ma „—”, „→”, „–”: tylko ASCII i „·”
    title = f"{meta['name']} - RECONSTRUCTED track (not AIS) · {res['start_utc']} to {res['end_utc']}"
    d.rectangle([0, 0, W, 58], fill=(255, 255, 255, 220))
    d.text((12, 8), title, fill=(0, 0, 0), font=font)
    sub = "  ".join(
        f"{a.get('asset_id') or a.get('line_id')}: {a['status']}"
        + (f" {a['offset_vs_failure_min']:+.0f} min vs failure" if "offset_vs_failure_min" in a else "")
        for a in res["assets"]) + f"   max implied SOG {res['speed']['max_kn']} kn"
    d.text((12, 32), sub, fill=(60, 60, 60), font=small)
    legend = ("Blue circles: waypoint uncertainty radius · X: fault location per sources · orange: damaged asset "
              "(cables.geojson) · dashed: AIS off · depth: EMODnet Bathymetry (darker = deeper, 0-200 m; white = no tile in cache)")
    d.rectangle([0, H - 26, W, H], fill=(255, 255, 255, 220))
    d.text((12, H - 21), legend, fill=(60, 60, 60), font=small)
    # podziałka 50 km
    km50 = 50_000 / (111_195.0 * k) / (lon1 - lon0) * W
    d.line([(W - 40 - km50, H - 40), (W - 40, H - 40)], fill=(0, 0, 0), width=3)
    d.text((W - 40 - km50, H - 60), "50 km", fill=(0, 0, 0), font=small)
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, optimize=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-plots", action="store_true")
    a = ap.parse_args()
    cfg = json.loads(CFG.read_text(encoding="utf-8"))
    tracks = json.loads(TRACKS.read_text(encoding="utf-8"))
    cables = json.loads(CABLES.read_text(encoding="utf-8"))
    report = {"asset_buffer_m": cfg["asset_buffer_m"], "sog_flag_kn": cfg["sog_flag_kn"],
              "source_file": "public/data/tracks/benchmarks.json", "results": []}
    for bid, rows in tracks["vessels"].items():
        meta = tracks["meta"][bid]
        res = check_one(bid, rows, meta, cables, cfg)
        report["results"].append(res)
        print(f"\n== {bid}: {res['waypoints']} WP, {res['points']} pkt, {res['duration_h']} h, "
              f"max SOG {res['speed']['max_kn']} kn {'FLAG' if res['speed']['flagged'] else ''}")
        for x in res["assets"]:
            print(f"   {x.get('asset_id') or x.get('line_id')}: {x['status']} "
                  f"przecięcia={x.get('crossings_utc')} min_dist={x.get('min_dist_km')} km "
                  f"offset={x.get('offset_vs_failure_min')} min"
                  f"{' (waypoint na linii: z konstrukcji)' if x.get('by_construction') else ''}; "
                  f"do miejsca awarii w chwili awarii: {x.get('track_to_fault_ref_at_failure_km')} km; "
                  f"najbliżej miejsca awarii: {x.get('track_min_dist_to_fault_ref_km')} km o "
                  f"{x.get('t_nearest_fault_ref_utc')} ({x.get('nearest_fault_ref_offset_vs_failure_min')} min)")
        if not a.no_plots:
            out = IMG_DIR / f"benchmark_{bid}.png"
            plot(bid, rows, meta, res, cables, out)
            print(f"   rysunek: {out.relative_to(ROOT)}")
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"\n[benchmarks] {OUT_JSON.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
