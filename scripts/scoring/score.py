"""
Funkcje pożądania (desirability), Cable Risk Score, kategoria, poziom dowodu i uzasadnienie.

Wynik = ważona średnia geometryczna czterech wymiarów zawsze dostępnych (proximity, anchor_reach,
behavior, trap_distance) z podłogą `floor`. Pułapka zerująca: trap_distance = floor, a przy
trap_zeroes_score = true wynik = 0 (zarys sekcja 5). Poziom dowodu nie mnoży wyniku.
Nazwy wymiarów i cech jak w lib/data/contract.ts (behavior = „behaviour”, trap_distance = „trap_clearance”).
"""
from __future__ import annotations

import math
from typing import Any

from .features import FEATURE_IDS, Episode, FeatureValue

DIMENSIONS = ("proximity", "anchor_reach", "behavior", "trap_distance")
EVIDENCE_TIERS = ("ais_only", "sar_confirmed", "dark_vessel", "position_integrity_anomaly")
CATEGORIES = ("accidental_risk", "behaviour_anomaly", "routine")
LEGACY_CATEGORY = {"accidental_risk": "accidental", "behaviour_anomaly": "anomaly", "routine": "normal"}


# ── funkcje pożądania ────────────────────────────────────────────
def ramp_up(x: float, lo: float, hi: float) -> float:
    """higher_better: 0 przy x <= lo, 1 przy x >= hi, liniowo pomiędzy."""
    if x <= lo:
        return 0.0
    if x >= hi:
        return 1.0
    return (x - lo) / (hi - lo)


def ramp_down(x: float, full: float, zero: float) -> float:
    """lower_better: 1 przy x <= full, 0 przy x >= zero."""
    return 1.0 - ramp_up(x, full, zero)


def band(x: float, lo_zero: float, lo_full: float, hi_full: float, hi_zero: float) -> float:
    """Trapez: 1 w [lo_full, hi_full], liniowo do 0 w lo_zero i hi_zero."""
    return min(ramp_up(x, lo_zero, lo_full), ramp_down(x, hi_full, hi_zero))


def feature_desirability(fid: str, f: FeatureValue, cfg: dict[str, Any]) -> float | None:
    if f.value is None:
        return None
    if fid == "speed_drop":
        if f.detail.get("stationary"):
            return 0.0  # SOG bliski zera = kotwica albo dryf, nie ciągnięcie
        b = cfg["speed_drop"]["band"]
        return band(f.value, b["lo_zero"], b["lo_full"], b["hi_full"], b["hi_zero"])
    if fid == "heading_divergence":
        c = cfg["heading_divergence"]
        return ramp_up(f.value, c["lo_deg"], c["hi_deg"])
    if fid == "slow_distance":
        c = cfg["slow_distance"]
        return ramp_up(f.value, c["lo_km"], c["hi_km"])
    if fid == "speed_jitter":
        c = cfg["speed_jitter"]
        return ramp_up(f.value, c["lo_kn"], c["hi_kn"])
    raise KeyError(fid)


# ── agregacja ────────────────────────────────────────────────────
def behavior_score(desir: dict[str, float | None], cfg: dict[str, Any]) -> tuple[float, list[str]]:
    """Ważona średnia dostępnych cech, wagi renormalizowane po cechach różnych od None. Zwraca (wartość, cechy null)."""
    w = cfg["behavior"]["feature_weights"]
    nulls = [k for k in FEATURE_IDS if desir.get(k) is None]
    avail = [(desir[k], w[k]) for k in FEATURE_IDS if desir.get(k) is not None and w[k] > 0]
    total = sum(wi for _, wi in avail)
    if total <= 0:
        return cfg["behavior"]["all_null_value"], nulls
    return sum(d * wi for d, wi in avail) / total, nulls


def geometric_mean(dims: dict[str, float], cfg: dict[str, Any]) -> float:
    w = cfg["weights"]
    floor = cfg["floor"]
    W = sum(w[k] for k in DIMENSIONS)
    return math.exp(sum(w[k] * math.log(max(floor, min(1.0, dims[k]))) for k in DIMENSIONS) / W)


def proximity_dim(min_dist_m: float, cfg: dict[str, Any]) -> float:
    c = cfg["proximity"]
    return ramp_down(min_dist_m, c["full_m"], c["zero_m"])


def anchor_reach_dim(depth_m: float | None, reach_m: float, cfg: dict[str, Any]) -> float:
    c = cfg["anchor_reach"]
    if depth_m is None:
        return c["unknown_depth_value"]
    return ramp_down(depth_m, reach_m, reach_m * (1.0 + c["margin_fraction"]))


def trap_dim(trap_dist_m: float, cfg: dict[str, Any]) -> float:
    if trap_dist_m <= 0:
        return cfg["floor"]
    return min(1.0, trap_dist_m / 1000.0 / cfg["traps"]["distance_scale_km"])


def category_for(
    ship_class: str, ais_type_code: int | None, behavior: float, has_episode: bool, cfg: dict[str, Any],
    behavior_measured: bool = True,
) -> str:
    """behavior_measured = False: żadna cecha nie została policzona (wartość neutralna), więc nie ma anomalii."""
    c = cfg["category"]
    if c["require_episode"] and not has_episode:
        return "routine"
    if (ais_type_code is not None and ais_type_code in c["accidental_ais_type_codes"]) or ship_class in c["accidental_ship_classes"]:
        return "accidental_risk"
    if behavior_measured and behavior >= c["behavior_anomaly_min"]:
        return "behaviour_anomaly"
    return "routine"


def score_dimensions(dims: dict[str, float], in_trap: bool, cfg: dict[str, Any], behavior_measured: bool = True) -> float:
    """behavior_measured = False i behavior.all_null_score_cap = "below_high" (v1.1): wynik < thresholds.high."""
    if in_trap and cfg["trap_zeroes_score"]:
        return 0.0
    s = geometric_mean(dims, cfg)
    if not behavior_measured and cfg["behavior"].get("all_null_score_cap") == "below_high":
        s = min(s, cfg["thresholds"]["high"] - 10 ** -cfg["output"]["decimals"])
    return s


# ── uzasadnienie (szablony, bez LLM) ─────────────────────────────
FEATURE_LABEL = {
    "speed_drop": "speed drop",
    "heading_divergence": "heading/COG divergence",
    "slow_distance": "slow distance over the asset",
    "speed_jitter": "speed jitter",
}
NULL_REASON_TEXT = {
    "no_heading": "no heading in the data",
    "sparse_ais": "AIS reports too sparse",
    "reconstructed_track": "reconstructed track",
    "rough_sea": "rough sea",
    "too_few_valid_points": "too few valid reports",
    "no_baseline": "no speed baseline",
    "no_sog": "no speed in the data",
    "depth_missing": "no depth data",
    "no_episode": "never inside an asset buffer",
}
BASELINE_TEXT = {
    "own": "its own speed before the episode",
    "own_after": "its own speed after the episode",
    "fleet_cell": "same-class vessels in the area",
}
TRAP_TEXT = {"anchorage": "an anchorage", "wind_farm": "a wind farm", "platform": "a platform zone", "port_approach": "a port approach"}


def _m(dist_m: float) -> str:
    return f"{dist_m:.0f} m" if dist_m < 1000 else f"{dist_m / 1000:.1f} km"


def explanation(
    *, ep: Episode | None, asset_name: str | None, buffer_m: float, diag: dict[str, Any] | None,
    features: dict[str, FeatureValue] | None, category: str, in_trap: bool, trap_type: str | None,
    nearest_asset_m: float | None,
) -> list[str]:
    """2-4 zdania po angielsku z wartości wymiarów."""
    out: list[str] = []
    if ep is None:
        far = f" (nearest {_m(nearest_asset_m)})" if nearest_asset_m is not None and math.isfinite(nearest_asset_m) else ""
        out.append(f"No cable or pipeline within the {_m(buffer_m)} buffer during the snapshot window{far}.")
        if in_trap:
            out.append(f"The vessel was inside {TRAP_TEXT.get(trap_type or '', 'a normal-traffic zone')}, where slow movement is normal, so the score is zeroed.")
        else:
            out.append("Behaviour features were not computed, so the score reflects distance only.")
        return out
    name = asset_name or ep.asset_id or "an unnamed asset"
    out.append(f"Closest approach to {name} was {_m(ep.min_dist_m)}, with {ep.distance_km:.1f} km travelled inside the {_m(buffer_m)} buffer.")
    sd = features["speed_drop"] if features else None
    base = (diag or {}).get("baseline", {})
    med = (diag or {}).get("sog_median_kn")
    if sd is not None and sd.value is not None and sd.detail.get("stationary"):
        out.append(f"Median speed over the asset was {med:.1f} kn, which is consistent with anchoring or drifting rather than dragging.")
    elif sd is not None and sd.value is not None:
        src = BASELINE_TEXT.get(base.get("source"), "baseline")
        pct = round(sd.value * 100)
        trend = "close to" if pct == 0 else (f"{pct}% below" if pct > 0 else f"{-pct}% above")
        out.append(f"Median speed over the asset was {med:.1f} kn, {trend} the baseline of {base['kn']:.1f} kn ({src}).")
    else:
        out.append("No speed baseline was available, so the speed drop could not be measured.")
    if in_trap:
        out.append(f"The vessel was inside {TRAP_TEXT.get(trap_type or '', 'a normal-traffic zone')}, where slow movement is normal, so the score is zeroed.")
    elif category == "accidental_risk":
        out.append("Fishing vessel: this is classed as accidental risk (gear snagging), not sabotage.")
    else:
        depth = (diag or {}).get("depth_median_m")
        reach = (diag or {}).get("anchor_reach_m")
        if depth is None:
            out.append("Seabed depth is unknown here (no EMODnet tile), so anchor reach is uncertain.")
        else:
            within = "within" if depth <= reach else "beyond"
            unk = " (length unknown)" if diag.get("length_unknown") else ""
            out.append(f"Seabed depth of about {depth:.0f} m is {within} the assumed anchor reach of {reach:.0f} m for a {diag['length_class']} vessel{unk}.")
    nulls = [k for k in FEATURE_IDS if features and features[k].value is None]
    if nulls and len(out) < 4:
        parts = [f"{FEATURE_LABEL[k]} ({NULL_REASON_TEXT.get(features[k].null_reason, features[k].null_reason)})" for k in nulls]
        out.append("Not computed: " + ", ".join(parts) + ".")
    return out[:4]


# ── ocena statku ─────────────────────────────────────────────────
def _r(x: float | None, nd: int) -> float | None:
    return None if x is None or not math.isfinite(x) else round(float(x), nd)


def evaluate_episode(tr, pctx, ep: Episode, cfg: dict[str, Any], fleet=None, sea=None) -> dict[str, Any]:
    """Wymiary, cechy i wynik jednego epizodu (bez zaokrągleń)."""
    import numpy as np

    from .features import compute_features

    mid = (ep.i0 + ep.i1) // 2
    hs = sea.hs_at(float(tr.t[mid]), float(tr.lat[mid]), float(tr.lon[mid])) if sea is not None else None
    feats, diag = compute_features(tr, pctx, ep, cfg, fleet, hs)
    desir = {k: feature_desirability(k, feats[k], cfg) for k in FEATURE_IDS}
    beh, nulls = behavior_score(desir, cfg)
    td = pctx.trap_dist_m[ep.i0:ep.i1 + 1]
    trap_med = float(np.median(td))
    in_trap = trap_med <= 0
    k = ep.i0 + int(np.argmin(td))
    dims = {
        "proximity": proximity_dim(ep.min_dist_m, cfg),
        "anchor_reach": anchor_reach_dim(diag["depth_median_m"], diag["anchor_reach_m"], cfg),
        "behavior": beh,
        "trap_distance": trap_dim(trap_med, cfg),
    }
    return {
        "episode": ep, "features": feats, "desirability": desir, "diag": diag, "dims": dims,
        "behavior_null_features": nulls, "in_trap": in_trap, "trap_type": pctx.trap_type[k] if math.isfinite(td.min()) else None,
        "score": score_dimensions(dims, in_trap, cfg, behavior_measured=len(nulls) < len(FEATURE_IDS)),
    }


def evaluate_vessel(
    tr, pctx, cfg: dict[str, Any], *, fleet=None, sea=None, asset_names=None, registry_ids=(), synthetic=False,
) -> dict[str, Any]:
    """
    Pełny wynik statku: wszystkie epizody, epizod o najwyższym wyniku jako główny, integralność pozycji.
    Zwraca słownik w formacie pól alerts_deck.json (zaokrąglony wg output.decimals).
    """
    import numpy as np

    from .features import find_episodes, position_integrity

    nd = cfg["output"]["decimals"]
    names = asset_names or {}
    basis = "synthetic" if synthetic else ("reconstructed" if tr.reconstructed else "real")
    episodes = find_episodes(tr, pctx, cfg)
    evals = [evaluate_episode(tr, pctx, ep, cfg, fleet, sea) for ep in episodes]
    integrity = position_integrity(tr, cfg)

    if evals:
        reg = set(registry_ids)
        rank = lambda e: (e["score"], e["dims"]["behavior"], e["episode"].asset_id in reg, -e["episode"].min_dist_m)  # noqa: E731
        evals.sort(key=rank, reverse=True)
        best = evals[0]
        ep, feats, desir, diag, dims = best["episode"], best["features"], best["desirability"], best["diag"], best["dims"]
        in_trap, trap_type, score = best["in_trap"], best["trap_type"], best["score"]
        nulls = best["behavior_null_features"]
    else:
        ep, diag = None, None
        feats = {k: FeatureValue(None, "no_episode") for k in FEATURE_IDS}
        desir = {k: None for k in FEATURE_IDS}
        beh, nulls = behavior_score(desir, cfg)
        if tr.n:
            k = int(np.argmin(pctx.asset_dist_m))
            from .features import anchor_reach_m

            reach = anchor_reach_m(tr.length_m, cfg)[0]
            d = pctx.depth_m[k]
            dims = {
                "proximity": proximity_dim(float(pctx.asset_dist_m[k]), cfg),
                "anchor_reach": anchor_reach_dim(None if math.isnan(d) else float(d), reach, cfg),
                "behavior": beh,
                "trap_distance": trap_dim(float(pctx.trap_dist_m[k]), cfg),
            }
            in_trap = bool(pctx.trap_dist_m[k] <= 0)
            trap_type = pctx.trap_type[k]
        else:
            dims = {"proximity": cfg["floor"], "anchor_reach": cfg["anchor_reach"]["unknown_depth_value"], "behavior": beh, "trap_distance": 1.0}
            in_trap, trap_type = False, None
        score = score_dimensions(dims, in_trap, cfg, behavior_measured=False)

    category = category_for(
        tr.ship_class, tr.ais_type_code, dims["behavior"], ep is not None, cfg,
        behavior_measured=len(nulls) < len(FEATURE_IDS),
    )
    nearest = float(np.min(pctx.asset_dist_m)) if tr.n else None
    expl = explanation(
        ep=ep, asset_name=names.get(ep.asset_id) if ep else None, buffer_m=cfg["episode"]["buffer_m"], diag=diag,
        features=feats, category=category, in_trap=in_trap, trap_type=trap_type, nearest_asset_m=nearest,
    )

    def feat_out(fid: str) -> dict[str, Any]:
        f = feats[fid]
        return {
            "value": _r(f.value, nd), "desirability": _r(desir[fid], nd), "null_reason": f.null_reason,
            "basis": "missing" if f.value is None else basis,
        }

    def ep_out(e: dict[str, Any]) -> dict[str, Any]:
        x = e["episode"]
        return {
            "asset_id": x.asset_id, "start_utc": _utc(x.t_start), "end_utc": _utc(x.t_end),
            "distance_km": _r(x.distance_km, nd), "min_dist_m": _r(x.min_dist_m, 1), "score": _r(e["score"], nd),
        }

    top = evals[: cfg["output"]["max_episodes"]]
    return {
        "score": _r(score, nd),
        "score_100": round(score * 100, 1),
        "dimensions": {k: _r(v, nd) for k, v in dims.items()},
        "behavior_null_features": nulls,
        "features": {k: feat_out(k) for k in FEATURE_IDS},
        "category": category,
        "in_trap": in_trap,
        "trap_type": trap_type if in_trap else None,
        "evidence_tier": "ais_only",
        "asset_id": ep.asset_id if ep else None,
        "episode": {"start_utc": _utc(ep.t_start), "end_utc": _utc(ep.t_end), "distance_km": _r(ep.distance_km, nd)} if ep else None,
        "episodes": [ep_out(e) for e in top],
        "n_episodes": len(evals),
        "density": tr.density,
        "median_interval_s": _r(tr.median_interval_s, 1),
        "baseline": (diag or {}).get("baseline"),
        "depth_m": _r((diag or {}).get("depth_median_m"), 1),
        "anchor_reach_m": (diag or {}).get("anchor_reach_m"),
        "length_class": (diag or {}).get("length_class"),
        "integrity": integrity,
        "dropped_records": tr.dropped,
        "explanation": " ".join(expl),
        "explanation_sentences": expl,
        "config_version": cfg["version"],
    }


def _utc(ts: float) -> str:
    from datetime import datetime, timezone

    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
