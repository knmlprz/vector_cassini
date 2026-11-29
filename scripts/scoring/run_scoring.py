#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: Cable Risk Score dla śladów w formacie tracks/*.json.

Czyta aktywny config (scripts/scoring/__init__.py → CONFIG_PATH, dziś config/scoring_config_v1.1.json), ślady i karty statków (metadane: typ, długość),
kontekst z public/data/ (cables.geojson, assets.json, traps.geojson, sea_state.json) i głębokość z
data/derived/dtm_*.tif. Dopisuje wynik do kart w alerts_deck.json i kopiuje config bajt w bajt do
public/data/scoring_config.json (to czyta UI); kopia powstaje tylko dla aktywnego configu.

Użycie (z katalogu repo):
    python3 scripts/scoring/run_scoring.py                      # mock: tracks/snapshot.json + alerts_deck.json
    python3 scripts/scoring/run_scoring.py --dry-run            # tylko statystyki, bez zapisu
    python3 scripts/scoring/run_scoring.py --tracks X --deck Y --out Z
Potem: python3 scripts/build_manifest.py

Pre-rejestracja: ślady benchmarków (tracks/benchmarks.json) wolno ocenić dopiero przy frozen = true.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from collections import Counter
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scoring import CONFIG_PATH, ROOT, ais_classes, load_config, missing_rationale  # noqa: E402
from scoring.context import Context  # noqa: E402
from scoring.features import FleetBaseline  # noqa: E402
from scoring.score import LEGACY_CATEGORY, evaluate_vessel  # noqa: E402
from scoring.trajectories import build_trajectory, from_track_rows  # noqa: E402

DATA = ROOT / "public" / "data"
DTM_GLOB = "data/derived/dtm_*.tif"

# pola dopisywane na najwyższym poziomie karty statku; reszta idzie do scoring_detail
TOP_FIELDS = ("score", "score_100", "dimensions", "features", "category", "evidence_tier", "asset_id", "episode", "explanation", "config_version")


def is_benchmark(path: Path, doc: dict) -> bool:
    return "benchmark" in path.name.lower() or any("benchmark" in str(k).lower() for k in doc)


def legacy_risk(res: dict) -> dict:
    """Blok `risk` w formacie WireVessel (lib/data/contract.ts), wypełniony z wyniku silnika."""
    return {
        "score": res["score"],
        "dims": dict(res["dimensions"]),
        "category": "trap" if res["in_trap"] else LEGACY_CATEGORY[res["category"]],
        "reasons": res["explanation_sentences"],
        "features": {k: f["basis"] for k, f in res["features"].items()},
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", type=Path, default=CONFIG_PATH)
    ap.add_argument("--tracks", type=Path, default=DATA / "tracks" / "snapshot.json")
    ap.add_argument("--deck", type=Path, default=DATA / "alerts_deck.json")
    ap.add_argument("--out", type=Path, default=None, help="domyślnie nadpisuje --deck")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)

    cfg = load_config(a.config)
    miss = missing_rationale(cfg)
    if miss:
        print(f"[scoring] parametry bez rationale w configu: {', '.join(miss)}", file=sys.stderr)
        return 2
    tracks = json.loads(a.tracks.read_text(encoding="utf-8"))
    if is_benchmark(a.tracks, tracks) and not cfg.get("frozen"):
        print("[scoring] odmawiam: ślady benchmarków można ocenić dopiero po zamrożeniu configu (frozen = true).", file=sys.stderr)
        return 3
    deck = json.loads(a.deck.read_text(encoding="utf-8"))
    if tracks.get("snapshot_utc") != deck.get("snapshot_utc"):
        print("[scoring] ślady i karty pochodzą z różnych snapshotów", file=sys.stderr)
        return 1
    snap_t = np.datetime64(deck["snapshot_utc"].replace("Z", "")).astype("datetime64[s]").astype(float)
    synthetic = bool(deck.get("synthetic"))

    dtms = sorted(ROOT.glob(DTM_GLOB))
    ctx = Context.from_files(DATA, cfg, dtms)
    if ctx.depth is None:
        print(f"[scoring] UWAGA: brak {DTM_GLOB}; głębokość nieznana (anchor_reach = wartość neutralna)", file=sys.stderr)

    # przebieg 1: trajektorie, kontekst punktów, baza floty
    fleet = FleetBaseline(cfg)
    prepared = []
    classes = ais_classes(cfg)
    for v in deck["vessels"]:
        rows = tracks["vessels"].get(v["id"])
        if not rows or v.get("ais_class", "A") not in classes:
            continue
        tr = build_trajectory(
            v["id"], from_track_rows(rows, tracks["columns"]), cfg, snapshot_t=snap_t, mmsi=v.get("mmsi"),
            ship_class=v.get("ship_type"), ais_type_code=v.get("ais_type_code"), length_m=v.get("length_m"),
            reconstructed=bool(tracks.get("reconstructed")),
        )
        if tr.n == 0:
            continue
        pctx = ctx.points(tr.lat, tr.lon, cfg["episode"]["buffer_m"])
        fleet.add(tr, pctx)
        prepared.append((v, tr, pctx))

    # przebieg 2: wynik
    results = {}
    for v, tr, pctx in prepared:
        res = evaluate_vessel(
            tr, pctx, cfg, fleet=fleet, sea=ctx.sea, asset_names=ctx.asset_names,
            registry_ids=ctx.registry_ids, synthetic=synthetic,
        )
        results[v["id"]] = res
        for k in TOP_FIELDS:
            v[k] = res[k]
        v["scoring_detail"] = {k: x for k, x in res.items() if k not in TOP_FIELDS}
        v["risk"] = legacy_risk(res)
    if getattr(ctx.depth, "close", None):
        ctx.depth.close()

    deck["scoring_config_version"] = cfg["version"]
    deck["scored_by"] = "scripts/scoring/run_scoring.py"

    s = np.array([r["score"] for r in results.values()])
    th = cfg["thresholds"]
    print(f"[scoring] config {cfg['version']} (frozen={cfg['frozen']}) · {len(results)} statków · DTM: {len(dtms)} plików")
    if s.size:
        print(f"[scoring] wynik: min {s.min():.3f} · mediana {np.median(s):.3f} · p90 {np.percentile(s, 90):.3f} · max {s.max():.3f}")
        print(f"[scoring] ≥ alert {th['alert']}: {(s >= th['alert']).sum()} · ≥ high {th['high']}: {(s >= th['high']).sum()}")
    print(f"[scoring] kategorie: {dict(Counter(r['category'] for r in results.values()))} · w pułapce: {sum(r['in_trap'] for r in results.values())}")
    flagged = {k: r["integrity"] for k, r in results.items() if r["integrity"]["position_integrity_anomaly"]}
    print(f"[scoring] integralność pozycji: {len(flagged)} statków z flagą {flagged if flagged else ''}")
    top = sorted(results.items(), key=lambda kv: -kv[1]["score"])[:8]
    for vid, r in top:
        print(f"  {vid:<22} {r['score']:.3f}  {r['category']:<18} {r['asset_id']}  dims={r['dimensions']}")

    if a.dry_run:
        return 0
    out = a.out or a.deck
    # czytelny JSON jak w build_mock.ts: tablice liczb (punkty śladów, współrzędne) w jednej linii
    pretty = re.sub(
        r"\[\s+([-\deE.,\s]+?)\s+\]", lambda m: "[" + re.sub(r"\s+", "", m.group(1)) + "]",
        json.dumps(deck, ensure_ascii=False, indent=1),
    )
    out.write_text(pretty + "\n", encoding="utf-8")
    if a.config.resolve() == CONFIG_PATH.resolve():
        shutil.copyfile(a.config, DATA / "scoring_config.json")
    print(f"[scoring] zapisano {out.relative_to(ROOT) if out.is_relative_to(ROOT) else out} · skopiowano config do public/data/scoring_config.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
