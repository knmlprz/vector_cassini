#!/usr/bin/env python3
"""
Yi Peng 3 na kotwicowisku w Kattegacie na zdjęciach Copernicus Sentinel-2 L2A (kontekst po incydencie).

Po zerwaniu BCS i C-Lion1 (17–18.11.2024) Yi Peng 3 stał na kotwicy w Kattegacie od ok. 20.11 do ok. 21.12.2024.
Pozycja kotwicowiska: 56.41165 N, 11.653553 E (Wikipedia, zob. config/benchmarks/yi_peng_3.waypoints.json).
Skrypt sprawdza, czy na bezchmurnych scenach z tego okresu przy tej pozycji widać obiekt o długości statku.

Kroki:
  1. STAC Planetary Computer (`sentinel-2-l2a`): sceny nad punktem w oknie postoju;
  2. wycinek 8 × 8 km (B02, B03, B04, B08 po 10 m, SCL po 20 m) przez HTTP range, bez pobierania całej sceny;
  3. odrzucenie scen bez danych w wycinku (np. krawędź pasa: katalog podaje wtedy 0% chmur, choć pikseli nie ma);
  4. udział czystej wody (SCL = 6) w promieniu 1 km od kotwicowiska;
  5. detekcja w NIR (B08): residuum względem mediany lokalnej > k · odporne odchylenie, spójne składowe,
     największa składowa w promieniu 1 km; długość i szerokość z PCA (zasięg pikseli + 1 piksel, czyli zgrubnie);
  6. zapis: public/data/optical_context.json (kontrakt OpticalContextFile, czyta go tryb Forensics),
     wycinki public/data/optical_chips/yi_peng_3/*.png i rysunek do pitchu docs/img/s2_yi_peng_3_kattegat.png.
     Potem: npm run data:manifest.

Czego to nie dowodzi: zdjęcie optyczne nie identyfikuje statku (to „obiekt o długości ok. 225 m w miejscu,
gdzie według źródeł stał Yi Peng 3”) i nie mówi nic o ciągnięciu kotwicy. Wynik nie zmienia Cable Risk Score.

    python3 -P scripts/sentinel2/find_yi_peng_3.py
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
import requests
from PIL import Image, ImageDraw, ImageFont
from pyproj import Transformer
from rasterio.windows import from_bounds
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_DATA = ROOT / "public/data"
OUT_JSON = PUBLIC_DATA / "optical_context.json"  # kontrakt: OpticalContextFile w lib/data/contract.ts
CHIPS = PUBLIC_DATA / "optical_chips/yi_peng_3"
OUT_PNG = ROOT / "docs/img/s2_yi_peng_3_kattegat.png"  # rysunek do pitchu
SCHEMA_VERSION = 1
WINDOW_ID = "yi_peng_3"  # okno benchmarku z config/windows.json
CHIP_PX = 360
ZOOM_HALF_PX = 60  # pół boku zoomu w pikselach 10 m = 1,2 km

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1"
SAS = "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a"
COLLECTION = "sentinel-2-l2a"
USER_AGENT = "vector-maritime-hackathon/0.1"

# kotwicowisko i okno postoju (źródła w config/benchmarks/yi_peng_3.waypoints.json i docs/benchmarks/SOURCES.md)
ANCHOR_LAT, ANCHOR_LON = 56.41165, 11.653553
ANCHOR_SOURCE = "https://en.wikipedia.org/wiki/2024_Baltic_Sea_submarine_cable_disruptions"
WINDOW = ("2024-11-19T00:00:00Z", "2024-12-22T00:00:00Z")
# postój na kotwicy według źródeł (od ok. 20.11, odpłynął ok. 21.12.2024)
STAY = {
    "from_utc": "2024-11-20T00:00:00Z",
    "to_utc": "2024-12-21T00:00:00Z",
    "sources": [
        ANCHOR_SOURCE,
        "https://www.bloomberg.com/news/articles/2024-12-21/chinese-vessel-linked-to-broken-baltic-sea-data-cables-sails-off",
        "https://www.lloydslist.com/LL1151916/Yi-Peng-3-sails-from-Danish-strait-amid-Swedish-claims-China-stifled-investigation",
    ],
}
VESSEL_LENGTH_M = 225  # Wikipedia; Babel podaje 217 m

HALF_M = 4000          # połowa boku wycinka
SEARCH_R_M = 1000      # promień szukania obiektu wokół kotwicowiska
LOCAL_WIN_PX = 15      # okno mediany tła (150 m)
K_SIGMA = 8.0          # próg residuum w odpornych odchyleniach
CLEAR_WATER_MIN = 0.95  # udział SCL = 6 w promieniu 1 km, od którego mierzymy długość
POSITION_WATER_MIN = 0.85  # poniżej tego jasna plama to najpewniej krawędź chmury, nie statek
BOA_OFFSET = 1000      # L2A baseline ≥ 04.00: odbicie = (DN - 1000) / 10000
BANDS = ["B02", "B03", "B04", "B08", "SCL"]


def log(msg: str) -> None:
    print(f"[s2] {msg}", flush=True)


def search_items() -> list[dict]:
    body = {
        "collections": [COLLECTION],
        "intersects": {"type": "Point", "coordinates": [ANCHOR_LON, ANCHOR_LAT]},
        "datetime": f"{WINDOW[0]}/{WINDOW[1]}",
        "limit": 200,
    }
    r = requests.post(f"{STAC}/search", json=body, headers={"User-Agent": USER_AGENT}, timeout=60)
    r.raise_for_status()
    return sorted(r.json()["features"], key=lambda f: f["properties"]["datetime"])


def read_crop(item: dict, token: str) -> dict | None:
    """Wycinek wokół kotwicowiska; None, gdy w wycinku nie ma danych."""
    epsg = item["properties"]["proj:epsg"]
    x, y = Transformer.from_crs(4326, epsg, always_xy=True).transform(ANCHOR_LON, ANCHOR_LAT)
    out: dict = {"epsg": epsg, "cx": x, "cy": y}
    for b in BANDS:
        with rasterio.open(f"{item['assets'][b]['href']}?{token}") as src:
            w = from_bounds(x - HALF_M, y - HALF_M, x + HALF_M, y + HALF_M, src.transform)
            out[b] = src.read(1, window=w, boundless=True, fill_value=0).astype("float32")
            if b == "B02":
                out["transform"] = src.window_transform(w)
    if not out["B08"].any():
        return None
    return out


def pixel_grid(c: dict) -> tuple[np.ndarray, np.ndarray]:
    """Odległość (m) każdego piksela 10 m od kotwicowiska, osobno w x i y."""
    t = c["transform"]
    h, w = c["B08"].shape
    xs = t.c + (np.arange(w) + 0.5) * t.a - c["cx"]
    ys = t.f + (np.arange(h) + 0.5) * t.e - c["cy"]
    return np.meshgrid(xs, ys)


def clear_water_fraction(c: dict) -> float:
    scl = np.kron(c["SCL"], np.ones((2, 2)))[: c["B08"].shape[0], : c["B08"].shape[1]]
    dx, dy = pixel_grid(c)
    near = np.hypot(dx, dy) <= SEARCH_R_M
    return float(np.mean(scl[near] == 6))


def detect(c: dict) -> dict | None:
    """Największy jasny obiekt w NIR w promieniu SEARCH_R_M od kotwicowiska."""
    nir = c["B08"] - BOA_OFFSET
    res = nir - ndi.median_filter(nir, LOCAL_WIN_PX)
    mad = float(np.median(np.abs(res - np.median(res))) * 1.4826)
    dx, dy = pixel_grid(c)
    mask = (res > K_SIGMA * mad) & (np.hypot(dx, dy) <= SEARCH_R_M)
    lab, n = ndi.label(mask)
    if n == 0:
        return None
    sizes = ndi.sum(mask, lab, range(1, n + 1))
    i = int(np.argmax(sizes)) + 1
    rr, cc = np.nonzero(lab == i)
    pts = np.c_[dx[rr, cc], dy[rr, cc]]
    ctr = pts.mean(0)
    _, _, vt = np.linalg.svd(pts - ctr, full_matrices=False)
    length = float(np.ptp((pts - ctr) @ vt[0]) + 10)
    width = float(np.ptp((pts - ctr) @ vt[1]) + 10)
    # azymut osi długiej (0–180°, od północy zgodnie z ruchem wskazówek zegara); y rośnie na północ
    az = float(np.degrees(np.arctan2(vt[0][0], vt[0][1])) % 180)
    lon, lat = Transformer.from_crs(c["epsg"], 4326, always_xy=True).transform(c["cx"] + ctr[0], c["cy"] + ctr[1])
    return {
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "distance_from_reported_anchorage_m": round(float(np.hypot(*ctr))),
        "length_m": round(length),
        "width_m": round(width),
        "axis_azimuth_deg": round(az),
        "pixels": int(len(rr)),
        "peak_nir_reflectance": round(float(nir[rr, cc].max()) / 10000, 3),
        "rows": rr.tolist(),
        "cols": cc.tolist(),
    }


# ── rysunek ────────────────────────────────────────────────────
def rgb(c: dict, ref: np.ndarray | None = None) -> np.ndarray:
    img = np.stack([c["B04"], c["B03"], c["B02"]], -1) - BOA_OFFSET
    src = img if ref is None else ref
    lo, hi = np.percentile(src, 1), np.percentile(src, 99.5)
    return (np.clip((img - lo) / (hi - lo), 0, 1) ** 0.6 * 255).astype("uint8")


def font(size: int):
    return ImageFont.load_default(size=size)


def panel(arr: np.ndarray, size: int, title: str, sub: str) -> Image.Image:
    im = Image.fromarray(arr).resize((size, size), Image.Resampling.NEAREST)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, size, 58], fill=(8, 13, 24))
    d.text((14, 8), title, font=font(22), fill=(255, 255, 255))
    d.text((14, 34), sub, font=font(16), fill=(170, 180, 195))
    return im


def zoom_box(c: dict, det: dict | None, half_px: int) -> tuple[int, int, int, int]:
    h, w = c["B08"].shape
    if det:
        r, q = int(np.mean(det["rows"])), int(np.mean(det["cols"]))
    else:
        r, q = h // 2, w // 2
    return r - half_px, r + half_px, q - half_px, q + half_px


def draw_figure(scenes: list[dict]) -> None:
    best = next(s for s in scenes if s["status"] == "measured")
    other = next((s for s in scenes if s["status"] == "position_only"), None)
    c, det = best["_crop"], best["detection"]
    S = 600
    r0, r1, c0, c1 = zoom_box(c, det, ZOOM_HALF_PX)

    full = rgb(c)
    ctx = panel(full, S, f"Sentinel-2 L2A · {best['datetime_utc'][:16].replace('T', ' ')} UTC", "Kattegat, 8 x 8 km around the reported anchorage")
    d = ImageDraw.Draw(ctx)
    k = S / full.shape[0]
    d.rectangle([c0 * k, r0 * k, c1 * k, r1 * k], outline=(250, 204, 21), width=3)
    ax, ay = S / 2, S / 2
    d.line([ax - 12, ay, ax + 12, ay], fill=(251, 146, 60), width=2)
    d.line([ax, ay - 12, ax, ay + 12], fill=(251, 146, 60), width=2)
    d.text((c0 * k, r1 * k + 6), "+ reported anchorage", font=font(15), fill=(251, 146, 60))

    zoom = full[r0:r1, c0:c1]
    zp = panel(zoom, S, "Zoom 1.2 x 1.2 km, 10 m pixels", f"Target ~{det['length_m']} x {det['width_m']} m · {det['distance_from_reported_anchorage_m']} m from anchorage")
    panels = [ctx, zp]
    if other:
        co = other["_crop"]
        zo = rgb(co)[r0:r1, c0:c1]
        od = other["detection"]
        sub = (f"Same spot, {od['distance_from_reported_anchorage_m']} m from anchorage · haze: length not measured"
               if od else "Cloud or haze over the anchorage")
        panels.append(panel(zo, S, f"{other['datetime_utc'][:10]} · same zoom", sub))

    cap_h = 150
    fig = Image.new("RGB", (S * len(panels) + 12 * (len(panels) - 1), S + cap_h), (8, 13, 24))
    for i, p in enumerate(panels):
        fig.paste(p, (i * (S + 12), 0))
    d = ImageDraw.Draw(fig)
    lines = [
        (f"Yi Peng 3 (bulk carrier, {VESSEL_LENGTH_M} m) was reported at anchor here from ~20 Nov to ~21 Dec 2024, after the BCS and C-Lion1 cable breaks.", 20, (255, 255, 255)),
        (f"A {det['length_m']} m elongated target sits {det['distance_from_reported_anchorage_m']} m from the reported position. Post-incident context: an optical image locates a vessel of that size, it does not identify it", 16, (170, 180, 195)),
        ("and says nothing about anchor dragging. Length is a rough pixel extent. Does not change the Cable Risk Score.", 16, (170, 180, 195)),
        ("Contains modified Copernicus Sentinel data [2024], via Microsoft Planetary Computer. scripts/sentinel2/find_yi_peng_3.py", 14, (120, 130, 145)),
    ]
    y = S + 18
    for text, size, col in lines:
        d.text((16, y), text, font=font(size), fill=col)
        y += size + 14
    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    fig.save(OUT_PNG, optimize=True)
    log(f"zapisano {OUT_PNG.relative_to(ROOT)}")


def write_chips(scenes: list[dict]) -> None:
    """
    Wycinki dla UI (tryb Forensics): public/data/optical_chips/<okno>/<scena>_zoom.png (1,2 × 1,2 km, ta sama ramka
    na każdej scenie) i _context.png (8 × 8 km z krzyżykiem kotwicowiska i ramką zoomu, tylko scena z pomiarem).
    Bez podpisów: tekst dokłada UI (po angielsku, z lib/labels.ts).
    """
    best = next(s for s in scenes if s["status"] == "measured")
    r0, r1, c0, c1 = zoom_box(best["_crop"], best["detection"], ZOOM_HALF_PX)
    CHIPS.mkdir(parents=True, exist_ok=True)
    for old in CHIPS.glob("*.png"):
        old.unlink()
    for s in scenes:
        if s["status"] not in ("measured", "position_only"):
            continue
        stem = s["datetime_utc"][:16].replace("-", "").replace(":", "")
        z = Image.fromarray(rgb(s["_crop"])[r0:r1, c0:c1]).resize((CHIP_PX, CHIP_PX), Image.Resampling.NEAREST)
        zp = CHIPS / f"{stem}_zoom.png"
        z.save(zp, optimize=True)
        s["chip_zoom"] = zp.relative_to(PUBLIC_DATA).as_posix()
        if s is best:
            full = rgb(s["_crop"])
            im = Image.fromarray(full).resize((CHIP_PX, CHIP_PX), Image.Resampling.LANCZOS)
            d = ImageDraw.Draw(im)
            k = CHIP_PX / full.shape[0]
            d.rectangle([c0 * k, r0 * k, c1 * k, r1 * k], outline=(250, 204, 21), width=2)
            a = CHIP_PX / 2
            d.line([a - 9, a, a + 9, a], fill=(251, 146, 60), width=2)
            d.line([a, a - 9, a, a + 9], fill=(251, 146, 60), width=2)
            cp = CHIPS / f"{stem}_context.png"
            im.save(cp, optimize=True)
            s["chip_context"] = cp.relative_to(PUBLIC_DATA).as_posix()
    log(f"wycinki: {CHIPS.relative_to(ROOT)}")


def main() -> int:
    items = search_items()
    log(f"sceny w katalogu: {len(items)}")
    tok = requests.get(SAS, headers={"User-Agent": USER_AGENT}, timeout=60).json()["token"]
    scenes: list[dict] = []
    for it in items:
        p = it["properties"]
        s = {
            "item_id": it["id"],
            "datetime_utc": p["datetime"],
            "catalogue_cloud_cover_pct": round(p.get("eo:cloud_cover", float("nan")), 1),
            "catalogue_nodata_pct": round(p.get("s2:nodata_pixel_percentage", float("nan")), 1),
            "sun_elevation_deg": round(90 - p["s2:mean_solar_zenith"], 1),
        }
        # wycinki czytamy tylko dla scen, które mają szansę coś pokazać (oszczędność transferu)
        if s["catalogue_cloud_cover_pct"] > 60:
            s["status"] = "cloudy_in_catalogue"
            scenes.append(s)
            continue
        crop = read_crop(it, tok)
        if crop is None:
            s["status"] = "no_data_at_anchorage"
            scenes.append(s)
            continue
        s["clear_water_fraction_1km"] = round(clear_water_fraction(crop), 3)
        det = detect(crop)
        if det and s["clear_water_fraction_1km"] >= CLEAR_WATER_MIN:
            s["status"] = "measured"
        elif det and s["clear_water_fraction_1km"] < POSITION_WATER_MIN:
            s["status"] = "cloud_over_anchorage"
            det = None
        elif det:
            s["status"] = "position_only"
            det = {k: det[k] for k in ("lat", "lon", "distance_from_reported_anchorage_m", "rows", "cols")}
        else:
            s["status"] = "no_target"
        s["detection"] = det
        s["_crop"] = crop
        scenes.append(s)
        log(f"{s['datetime_utc'][:16]} {s['status']} woda={s['clear_water_fraction_1km']} "
            + (f"L={det.get('length_m', '?')} m d={det['distance_from_reported_anchorage_m']} m" if det else ""))

    if not any(s["status"] == "measured" for s in scenes):
        log("brak sceny z pomiarem: rysunku nie tworzę")
    else:
        draw_figure(scenes)
        write_chips(scenes)

    def public(s: dict) -> dict:
        o = {k: v for k, v in s.items() if not k.startswith("_")}
        if o.get("detection"):
            o["detection"] = {k: v for k, v in o["detection"].items() if k not in ("rows", "cols")}
        return o

    measured = [s for s in scenes if s["status"] == "measured"]
    item = {
        "id": "yi_peng_3_kattegat_anchorage",
        "window_id": WINDOW_ID,
        "vessel_name": "Yi Peng 3",
        "kind": "post_incident_location",
        "title": "Yi Peng 3 at its reported Kattegat anchorage",
        "reported_position": {"lat": ANCHOR_LAT, "lon": ANCHOR_LON, "source": ANCHOR_SOURCE},
        "reported_stay": STAY,
        "vessel_length_m": VESSEL_LENGTH_M,
        "search_window_utc": list(WINDOW),
        "summary": (
            f"{len(scenes)} Sentinel-2 scenes checked during the reported stay; "
            + (f"on {measured[0]['datetime_utc'][:10]} a ~{measured[0]['detection']['length_m']} m elongated target sits "
               f"{measured[0]['detection']['distance_from_reported_anchorage_m']} m from the reported anchorage (vessel length {VESSEL_LENGTH_M} m)."
               if measured else "no clear scene allowed a measurement.")
        ),
        "scenes": [public(s) for s in scenes],
    }
    out = {
        "schema_version": SCHEMA_VERSION,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "script": "scripts/sentinel2/find_yi_peng_3.py",
        "source": "Copernicus Sentinel-2 L2A via Microsoft Planetary Computer (STAC 'sentinel-2-l2a', COG)",
        "license": "Copernicus Sentinel data, free and open: contains modified Copernicus Sentinel data [2024]",
        "method": (f"NIR (B08) residual over a {LOCAL_WIN_PX * 10} m median background > {K_SIGMA} robust SD, "
                   f"largest component within {SEARCH_R_M} m of the reported position; length/width = PCA pixel extent + 10 m; "
                   f"length measured only when at least {CLEAR_WATER_MIN:.0%} of SCL pixels within {SEARCH_R_M} m are water, "
                   f"position only when at least {POSITION_WATER_MIN:.0%}."),
        "note": ("Post-incident context only. An optical image locates a vessel-sized target at the reported position; "
                 "it does not identify the vessel and says nothing about anchor dragging. Does not change the Cable Risk Score."),
        "items": [item],
    }
    OUT_JSON.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    log(f"zapisano {OUT_JSON.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
