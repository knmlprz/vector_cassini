#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: siatka ryzyka nad Bałtykiem (PROMPT_04, faza 3).

Regularna siatka (config/validation.json → grid; 0.025°) z trzema warstwami uint8:
  0 max_score   najwyższy Cable Risk Score epizodu, który przeszedł przez komórkę (długie nagranie ruchu
                normalnego z build_snapshot.py --normal-traffic, gdy jest; inaczej snapshot),
  1 exposure    ekspozycja statyczna = obecność obiektu × anchor_reach (dla klasy długości z configu) × nie-pułapka,
  2 flags       bity: 1 = w komórce jest kabel/rurociąg, 2 = głębokość znana (EMODnet), 4 = środek w pułapce zerującej.
Układ binarny opisuje scan_grid.meta.json. Wynik liczy silnik z scripts/scoring/ (zamrożony config), siatka go nie zmienia.

Użycie (z katalogu repo, po build_snapshot.py i run_scoring.py):
    python3 scripts/grid/build_grid.py
    python3 scripts/grid/build_grid.py --cell 0.1
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import shapely

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "validation"))

from common import DATA, ROOT, episode_scores, load_config, load_context, load_validation_cfg, prepare_snapshot  # noqa: E402
from scoring.context import _project, project_points  # noqa: E402
from scoring import CONFIG_PATH  # noqa: E402
from scoring.score import anchor_reach_dim  # noqa: E402

OUT_BIN = DATA / "scan_grid.bin"
OUT_META = DATA / "scan_grid.meta.json"
FULL_TRACKS = ROOT / "data" / "derived" / "ais_tracks_full.json"
NT_TRACKS = ROOT / "data" / "derived" / "normal_traffic_tracks.json"
NT_DECK = ROOT / "data" / "derived" / "normal_traffic_deck.json"
NODATA = 255
SCALE = 254  # wartość 0..1 -> 0..254


def q(x: np.ndarray) -> np.ndarray:
    return np.clip(np.round(x * SCALE), 0, SCALE).astype(np.uint8)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cell", type=float, default=None, help="rozmiar komórki w stopniach")
    a = ap.parse_args(argv)
    cfg = load_config()
    g = load_validation_cfg()["grid"]
    cell = a.cell or g["cell_deg"]
    x0, y0, x1, y1 = g["bbox_lon_lat"]
    nx, ny = int(round((x1 - x0) / cell)), int(round((y1 - y0) / cell))
    ctx = load_context(cfg)

    # warstwa 0: maks. wynik epizodu na komórkę (wszystkie punkty epizodu)
    summary = json.loads((DATA / "ais_snapshot_summary.json").read_text(encoding="utf-8")) if (DATA / "ais_snapshot_summary.json").exists() else {}
    real = summary.get("status") == "ok" and FULL_TRACKS.exists()
    long_rec = NT_TRACKS.exists() and NT_DECK.exists()
    if long_rec:
        prepared, fleet, _, deck = prepare_snapshot(cfg, ctx, NT_TRACKS, NT_DECK)
    else:
        prepared, fleet, _, deck = prepare_snapshot(cfg, ctx, FULL_TRACKS if real else DATA / "tracks" / "snapshot.json", DATA / "alerts_deck.json")
    best = np.full(nx * ny, -1.0)
    n_eps = 0
    for p in prepared:
        for ep, ev in zip(p.episodes, episode_scores(p, cfg, fleet, ctx)):
            n_eps += 1
            lat, lon = p.tr.lat[ep.i0:ep.i1 + 1], p.tr.lon[ep.i0:ep.i1 + 1]
            c = np.floor((lon - x0) / cell).astype(int)
            rr = np.floor((lat - y0) / cell).astype(int)
            ok = (c >= 0) & (c < nx) & (rr >= 0) & (rr < ny)
            idx = rr[ok] * nx + c[ok]
            np.maximum.at(best, idx, ev["score"])
    score_layer = np.where(best < 0, NODATA, q(np.maximum(best, 0))).astype(np.uint8)

    # warstwa 1 i 2: ekspozycja statyczna
    cols, rows = np.meshgrid(np.arange(nx), np.arange(ny))
    cols, rows = cols.ravel(), rows.ravel()
    boxes = shapely.box(x0 + cols * cell, y0 + rows * cell, x0 + (cols + 1) * cell, y0 + (rows + 1) * cell)
    boxes_p = _project(shapely.GeometryCollection(list(boxes)))  # jedna transformacja dla wszystkich komórek
    boxes_p = np.array(list(boxes_p.geoms), dtype=object)
    has_asset = np.zeros(nx * ny, dtype=bool)
    src, _ = ctx._asset_tree.query(boxes_p, predicate="intersects")
    has_asset[np.unique(src)] = True
    clat = y0 + (rows + 0.5) * cell
    clon = x0 + (cols + 0.5) * cell
    in_trap = np.zeros(nx * ny, dtype=bool)
    if ctx._trap_tree is not None:
        s, _ = ctx._trap_tree.query(project_points(clat, clon), predicate="within")
        in_trap[np.unique(s)] = True
    depth = np.full(nx * ny, np.nan)
    if ctx.depth is not None and has_asset.any():
        depth[has_asset] = ctx.depth(clat[has_asset], clon[has_asset])
    cls = next(c for c in cfg["anchor_reach"]["classes"] if c["name"] == g["exposure_length_class"])
    reach = float(cls["reach_depth_m"])
    ar = np.array([anchor_reach_dim(None if np.isnan(d) else float(d), reach, cfg) for d in depth])
    exposure = np.where(has_asset, ar * (~in_trap), 0.0)
    exp_layer = np.where(has_asset, q(exposure), NODATA).astype(np.uint8)
    flags = (has_asset * 1 + (~np.isnan(depth)) * 2 + in_trap * 4).astype(np.uint8)

    data = np.concatenate([score_layer, exp_layer, flags])
    OUT_BIN.write_bytes(data.tobytes())
    commit = subprocess.run(["git", "log", "-1", "--format=%H", "--", CONFIG_PATH.relative_to(ROOT).as_posix()], cwd=ROOT,
                            capture_output=True, text=True).stdout.strip() or None
    meta = {
        "schema_version": 1,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/grid/build_grid.py",
        "file": "scan_grid.bin",
        "bytes": OUT_BIN.stat().st_size,
        "snapshot_utc": deck["snapshot_utc"],
        "traffic": "normal_traffic_recording" if long_rec else "snapshot",
        "traffic_start_utc": deck.get("window_start_utc"),
        "synthetic": bool(deck.get("synthetic")),
        "scoring_config_version": cfg["version"],
        "config_commit": commit,
        "bbox_lon_lat": [x0, y0, x1, y1],
        "cell_deg": cell,
        "nx": nx,
        "ny": ny,
        "layout": {
            "dtype": "uint8",
            "order": "layer-major, then row-major: offset = layer * nx * ny + row * nx + col",
            "row_0": "southernmost row (lat from bbox[1]); col 0 = westernmost (lon from bbox[0])",
            "cell_bounds": "lon in [bbox[0] + col*cell_deg, +cell_deg), lat in [bbox[1] + row*cell_deg, +cell_deg)",
        },
        "layers": [
            {"index": 0, "name": "max_score", "encoding": f"value / {SCALE} = max Cable Risk Score of episodes touching the cell (normal-traffic recording, see traffic_start_utc..snapshot_utc); {NODATA} = no episode"},
            {"index": 1, "name": "exposure", "encoding": f"value / {SCALE} = asset present × anchor_reach (class '{g['exposure_length_class']}', reach {reach:.0f} m, depth at cell centre; unknown depth = {cfg['anchor_reach']['unknown_depth_value']}) × not in a zeroing trap; {NODATA} = no asset in cell"},
            {"index": 2, "name": "flags", "encoding": "bit 1 = asset in cell, bit 2 = depth known (EMODnet), bit 4 = cell centre inside a zeroing normal-traffic zone"},
        ],
        "stats": {
            "cells": nx * ny,
            "cells_with_episode": int((score_layer != NODATA).sum()),
            "cells_score_above_alert": int(((score_layer != NODATA) & (best >= cfg["thresholds"]["alert"])).sum()),
            "cells_with_asset": int(has_asset.sum()),
            "cells_with_asset_depth_known": int((has_asset & ~np.isnan(depth)).sum()),
            "cells_with_asset_in_trap": int((has_asset & in_trap).sum()),
            "episodes": n_eps,
        },
    }
    OUT_META.write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"[grid] {nx}×{ny} = {nx * ny} komórek · {OUT_BIN.stat().st_size / 1024:.0f} KiB · {meta['stats']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
