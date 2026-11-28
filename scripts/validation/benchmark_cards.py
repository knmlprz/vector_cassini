#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: karty benchmarków w alerts_deck.json (PROMPT_04, faza 4).

Dopisuje do alerts_deck.json tablicę `benchmark_cards`: po jednej karcie na udokumentowany incydent
z tracks/benchmarks.json, z wynikiem z tego samego silnika (zamrożony config) i z flagami
benchmark = true, reconstructed = true. Karty są osobno od `vessels`, bo ślady są z lat 2023-2024
i nie należą do snapshotu (UI nie może ich pokazać jako statków „teraz” na mapie).

Użycie (z katalogu repo, po run_scoring.py):
    python3 scripts/validation/benchmark_cards.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import DATA, ROOT, Prepared, load_config, load_context, prepare_benchmarks, vessel_result  # noqa: E402
from scoring.score import LEGACY_CATEGORY  # noqa: E402

DECK = DATA / "alerts_deck.json"
TOP_FIELDS = ("score", "score_100", "dimensions", "features", "category", "evidence_tier", "asset_id", "episode", "explanation", "config_version")


def severity(score: float, th: dict) -> str:
    return "high" if score >= th["high"] else "medium" if score >= th["alert"] else "low"


def main() -> int:
    cfg = load_config()
    ctx = load_context(cfg)
    doc = json.loads((DATA / "tracks" / "benchmarks.json").read_text(encoding="utf-8"))
    deck = json.loads(DECK.read_text(encoding="utf-8"))
    th = cfg["thresholds"]
    cards = []
    for bid, meta, tr, pctx, eps in prepare_benchmarks(cfg, ctx, DATA / "tracks" / "benchmarks.json"):
        res = vessel_result(Prepared(meta, tr, pctx, eps), cfg, None, ctx)
        rows = doc["vessels"][bid]
        damaged = meta["damaged"]
        asset_ids = [d.get("asset_id") or d.get("line_id") for d in damaged]
        events = [{"t_utc": d["failure_utc"], "kind": "cable", "text": f"Reported failure of {d.get('asset_id') or d.get('line_id')} (source: {d.get('failure_source', 'see meta')})."}
                  for d in damaged]
        for g in meta.get("ais_gaps", []):
            events.append({"t_utc": g["start_utc"], "kind": "ais", "text": f"AIS gap until {g['end_utc']}: {g.get('note', '')}".strip()})
        events.sort(key=lambda e: e["t_utc"])
        card = {
            "id": f"benchmark-{bid}",
            "benchmark": True,
            "reconstructed": True,
            "window_id": meta.get("window_id"),
            "name": meta.get("name"), "mmsi": meta.get("mmsi"), "imo": meta.get("imo"), "flag": meta.get("flag"),
            "ship_type": meta.get("ship_type"), "length_m": meta.get("length_m"),
            **{k: res[k] for k in TOP_FIELDS},
            "scoring_detail": {k: x for k, x in res.items() if k not in TOP_FIELDS},
            "risk": {
                "score": res["score"], "dims": dict(res["dimensions"]),
                "category": "trap" if res["in_trap"] else LEGACY_CATEGORY[res["category"]],
                "reasons": res["explanation_sentences"],
                "features": {k: f["basis"] for k, f in res["features"].items()},
            },
            "evidence": "AIS_ONLY",
            "incidents": [{
                "id": f"BENCH-{bid}",
                "type": "ANCHOR_DRAG",
                "title": f"Documented incident: {meta.get('name')}",
                "start_utc": damaged[0]["failure_utc"] if damaged else res["episode"]["start_utc"],
                "end_utc": max(d["failure_utc"] for d in damaged) if damaged else res["episode"]["end_utc"],
                "ongoing": False,
                "asset_ids": asset_ids,
                "severity": severity(res["score"], th),
                "evidence": "AIS_ONLY",
                "summary": "Historical benchmark. The track is reconstructed from public reporting, not recorded AIS; positions carry an uncertainty radius.",
                "metrics": [["Score (frozen config)", f"{res['score']:.2f}"], ["Max-score asset", res["asset_id"] or "none"]],
                "events": events,
                "track": [r[:6] for r in rows],
                "track_reconstructed": True,
                "sar": [],
                "status": "Closed (historical benchmark)",
            }],
            "sources": meta.get("sources", []),
        }
        cards.append(card)
    deck["benchmark_cards"] = cards
    pretty = re.sub(
        r"\[\s+([-\deE.,\s]+?)\s+\]", lambda m: "[" + re.sub(r"\s+", "", m.group(1)) + "]",
        json.dumps(deck, ensure_ascii=False, indent=1),
    )
    DECK.write_text(pretty + "\n", encoding="utf-8")
    print(f"[benchmarks] {len(cards)} kart w {DECK.relative_to(ROOT)}: " + ", ".join(f"{c['id']}={c['score']}" for c in cards))
    return 0


if __name__ == "__main__":
    sys.exit(main())
