"""
Wspólne wczytywanie dla walidacji i siatki ryzyka: ten sam silnik co run_scoring.py (scripts/scoring/),
bez żadnej własnej logiki wyniku. Trajektorie, kontekst punktów i epizody liczymy raz; przy analizie
wrażliwości zmieniają się tylko progi i wagi, więc wystarczy ponownie wywołać evaluate_episode.
"""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scoring import ROOT, ais_classes, load_config  # noqa: E402
from scoring.context import Context, PointContext  # noqa: E402
from scoring.features import Episode, FleetBaseline, find_episodes  # noqa: E402
from scoring.score import evaluate_episode, evaluate_vessel  # noqa: E402
from scoring.trajectories import Trajectory, build_trajectory, from_track_rows  # noqa: E402

DATA = ROOT / "public" / "data"
DTM_GLOB = "data/derived/dtm_*.tif"
VALIDATION_CFG = ROOT / "config" / "validation.json"


def iso_ts(s: str) -> float:
    return float(np.datetime64(s.replace("Z", "")).astype("datetime64[s]").astype(float))


def load_validation_cfg() -> dict[str, Any]:
    return json.loads(VALIDATION_CFG.read_text(encoding="utf-8"))


def load_context(cfg: dict[str, Any]) -> Context:
    return Context.from_files(DATA, cfg, sorted(ROOT.glob(DTM_GLOB)))


@dataclass
class Prepared:
    vessel: dict[str, Any]
    tr: Trajectory
    pctx: PointContext
    episodes: list[Episode]


def prepare_snapshot(cfg: dict[str, Any], ctx: Context, tracks_path: Path, deck_path: Path) -> tuple[list[Prepared], FleetBaseline, dict, dict]:
    """Jak run_scoring.py (przebieg 1): trajektorie z kart decku i śladów, kontekst, baza floty, epizody."""
    tracks = json.loads(tracks_path.read_text(encoding="utf-8"))
    deck = json.loads(deck_path.read_text(encoding="utf-8"))
    if tracks.get("snapshot_utc") != deck.get("snapshot_utc"):
        raise SystemExit(f"{tracks_path} i {deck_path} pochodzą z różnych snapshotów")
    snap_t = iso_ts(deck["snapshot_utc"])
    fleet = FleetBaseline(cfg)
    out: list[Prepared] = []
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
        out.append(Prepared(v, tr, pctx, find_episodes(tr, pctx, cfg)))
    return out, fleet, tracks, deck


def prepare_benchmarks(cfg: dict[str, Any], ctx: Context, path: Path) -> list[tuple[str, dict, Trajectory, PointContext, list[Episode]]]:
    """Ślady odtworzone z raportów (tracks/benchmarks.json): kolumny t/ais -> t_unix_s/ais_on, chwila = ostatni punkt."""
    doc = json.loads(path.read_text(encoding="utf-8"))
    cols = ["t_unix_s" if c == "t" else "ais_on" if c == "ais" else c for c in doc["columns"]]
    out = []
    for bid, rows in doc["vessels"].items():
        m = doc["meta"][bid]
        tr = build_trajectory(
            bid, from_track_rows(rows, cols), cfg, snapshot_t=float(rows[-1][0]), mmsi=m.get("mmsi"),
            ship_class=m.get("ship_type"), length_m=m.get("length_m"), reconstructed=True,
        )
        pctx = ctx.points(tr.lat, tr.lon, cfg["episode"]["buffer_m"])
        out.append((bid, m, tr, pctx, find_episodes(tr, pctx, cfg)))
    return out


def episode_scores(p: Prepared, cfg: dict[str, Any], fleet: FleetBaseline, ctx: Context) -> list[dict[str, Any]]:
    return [evaluate_episode(p.tr, p.pctx, ep, cfg, fleet, ctx.sea) for ep in p.episodes]


def vessel_result(p: Prepared, cfg: dict[str, Any], fleet: FleetBaseline, ctx: Context, synthetic: bool = False) -> dict[str, Any]:
    return evaluate_vessel(
        p.tr, p.pctx, cfg, fleet=fleet, sea=ctx.sea, asset_names=ctx.asset_names,
        registry_ids=ctx.registry_ids, synthetic=synthetic,
    )


def closest_time(tr: Trajectory, pctx: PointContext, ep: Episode) -> float:
    d = pctx.near[ep.asset_id][ep.i0:ep.i1 + 1]
    return float(tr.t[ep.i0 + int(np.argmin(d))])


__all__ = [
    "ROOT", "DATA", "load_config", "load_validation_cfg", "load_context", "prepare_snapshot", "prepare_benchmarks",
    "episode_scores", "vessel_result", "closest_time", "evaluate_episode", "Prepared", "iso_ts",
]
