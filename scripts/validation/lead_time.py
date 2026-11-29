"""
Wyprzedzenie alertu (lead time) na benchmarkach: ile minut przed awarią wynik epizodu nad uszkodzonym
obiektem pierwszy raz przekroczyłby próg alertu, gdyby system widział ślad tylko do danej chwili.

Metoda (przyczynowa, bez zaglądania w przyszłość): dla każdego punktu śladu o czasie t <= chwila awarii
obcinamy trajektorię i kontekst punktów do [0, t], na nowo wyznaczamy epizody i liczymy wynik tym samym
silnikiem (evaluate_episode, zamrożony config). Baza prędkości „po epizodzie” w obciętym śladzie nie istnieje,
więc nie przecieka do wyniku. Pierwsze t, w którym epizod nad uszkodzonym obiektem trwający w chwili t
ma wynik >= próg alertu, to chwila alertu; lead time = awaria - t.

Uwaga: ślady benchmarków są odtworzone z raportów (punkt w chwili i miejscu awarii z konstrukcji),
więc wynik jest orientacyjny, a nie niezależnym dowodem.
"""
from __future__ import annotations

from dataclasses import replace
from typing import Any

import numpy as np

from common import iso_ts  # noqa: E402
from scoring.context import PointContext  # noqa: E402
from scoring.features import find_episodes  # noqa: E402
from scoring.score import evaluate_episode  # noqa: E402
from scoring.trajectories import Trajectory  # noqa: E402

TR_ARRAYS = ("t", "lat", "lon", "sog", "cog", "heading")


def prefix(tr: Trajectory, pctx: PointContext, k: int) -> tuple[Trajectory, PointContext]:
    """Ślad i kontekst obcięte do punktów 0..k włącznie."""
    s = slice(0, k + 1)
    tr_k = replace(tr, **{a: getattr(tr, a)[s] for a in TR_ARRAYS})
    pctx_k = PointContext(
        asset_id=pctx.asset_id[s], asset_dist_m=pctx.asset_dist_m[s], depth_m=pctx.depth_m[s],
        trap_dist_m=pctx.trap_dist_m[s], trap_type=pctx.trap_type[s],
        near={a: d[s] for a, d in pctx.near.items()},
    )
    return tr_k, pctx_k


def first_alert(tr: Trajectory, pctx: PointContext, asset: str, fail_t: float, cfg: dict[str, Any], ctx) -> dict[str, Any]:
    """Pierwsza chwila t <= fail_t, w której trwający epizod nad `asset` ma wynik >= próg alertu."""
    alert = cfg["thresholds"]["alert"]
    near = pctx.near.get(asset)
    if near is None:
        return {"status": "never_in_buffer"}
    inside = near <= cfg["episode"]["buffer_m"]
    best = 0.0
    for k in range(tr.n):
        t = float(tr.t[k])
        if t > fail_t:
            break
        if not inside[k]:
            continue
        tr_k, pctx_k = prefix(tr, pctx, k)
        live = [e for e in find_episodes(tr_k, pctx_k, cfg) if e.asset_id == asset and e.i1 == k]
        for ep in live:
            ev = evaluate_episode(tr_k, pctx_k, ep, cfg, None, ctx.sea)
            best = max(best, ev["score"])
            if ev["score"] >= alert:
                computed = [f for f, v in ev["features"].items() if v.value is not None]
                return {
                    "status": "alert_before_failure", "alert_t": t, "score_at_alert": ev["score"],
                    "lead_min": (fail_t - t) / 60, "episode_start_t": ep.t_start,
                    "behaviour_features_at_alert": computed,
                }
    return {"status": "no_alert_before_failure", "max_score_before_failure": best}


def lead_times(cfg: dict[str, Any], ctx, bench) -> list[dict[str, Any]]:
    out = []
    for bid, meta, tr, pctx, _eps in bench:
        for d in meta["damaged"]:
            asset = d.get("asset_id") or d.get("line_id")
            res = first_alert(tr, pctx, asset, iso_ts(d["failure_utc"]), cfg, ctx)
            out.append({"benchmark": bid, "name": meta.get("name"), "asset": asset, "failure_utc": d["failure_utc"], **res})
    return out


__all__ = ["lead_times", "first_alert", "prefix"]
