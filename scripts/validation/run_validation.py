#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: walidacja zamrożonego Cable Risk Score (PROMPT_04, faza 2).

Wejście: config/scoring_config.json albo --config (np. config/scoring_config_v1.1.json; musi mieć frozen = true
i być zacommitowany bez zmian),
config/validation.json (parametry Monte Carlo), public/data/tracks/benchmarks.json (ślady odtworzone),
ruch normalny: długie nagranie data/derived/normal_traffic_{tracks,deck}.json (build_snapshot.py --normal-traffic,
klasa A i B), a gdy go brak: snapshot data/derived/ais_tracks_full.json + public/data/alerts_deck.json albo mock.

Wyjście: aktywny config (scripts/scoring.CONFIG_PATH, v1.1) -> public/data/validation_report.json (angielski, dla UI)
i docs/VALIDATION_REPORT.md; inny config (np. v1.0: --config config/scoring_config.json) ->
validation_report_v<wersja>.json i docs/VALIDATION_REPORT_v<wersja>.md.
Wszystkie liczby w raporcie liczy ten skrypt. Słownictwo: „consistent with N documented incidents”,
„N alerts per M vessel-episodes in H hours of normal traffic”; nigdy „accuracy” ani „detection rate”.

Użycie (z katalogu repo):
    python3 scripts/validation/run_validation.py
    python3 scripts/validation/run_validation.py --runs 20      # szybki przebieg wrażliwości
    python3 scripts/validation/run_validation.py --config config/scoring_config.json   # v1.0
"""
from __future__ import annotations

import argparse
import copy
import json
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import (  # noqa: E402
    DATA, ROOT, Prepared, closest_time, episode_scores, iso_ts, load_config, load_context, load_validation_cfg,
    prepare_benchmarks, prepare_snapshot, vessel_result,
)
from lead_time import lead_times  # noqa: E402
from scoring import CONFIG_PATH  # noqa: E402
from scoring.features import FEATURE_IDS  # noqa: E402

FULL_TRACKS = ROOT / "data" / "derived" / "ais_tracks_full.json"
NT_TRACKS = ROOT / "data" / "derived" / "normal_traffic_tracks.json"
NT_DECK = ROOT / "data" / "derived" / "normal_traffic_deck.json"
NT_SUMMARY = DATA / "normal_traffic_summary.json"
TRAP_GROUPS = {"anchorage": ["anchorage"], "tss_fairway": ["tss", "fairway"], "wind_farm": ["wind_farm"],
               "port_approach": ["port_approach"], "platform": ["platform"]}


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.strip()


def check_frozen(cfg: dict, rel: str) -> str:
    if not cfg.get("frozen"):
        raise SystemExit(f"[validation] przerywam: {rel} nie ma frozen = true")
    if git("status", "--porcelain", "--", rel):
        raise SystemExit(f"[validation] przerywam: {rel} ma niezacommitowane zmiany")
    commit = git("log", "-1", "--format=%H", "--", rel)
    if not commit:
        raise SystemExit(f"[validation] przerywam: {rel} nie jest zacommitowany")
    return commit


def r(x, nd=4):
    return None if x is None else round(float(x), nd)


def utc(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def dist(scores: list[float], alert: float) -> dict:
    a = np.asarray(scores, dtype=float)
    if not a.size:
        return {"n": 0}
    return {
        "n": int(a.size), "min": r(a.min()), "median": r(np.median(a)), "p90": r(np.percentile(a, 90)), "max": r(a.max()),
        "n_above_alert": int((a >= alert).sum()), "share_above_alert": r((a >= alert).mean()),
        "n_zero": int((a == 0).sum()),
    }


# ── benchmarki ───────────────────────────────────────────────────
def feature_report(feats: dict) -> dict:
    return {k: ({"value": r(f.value), "null_reason": None} if f.value is not None else {"value": None, "null_reason": f.null_reason})
            for k, f in feats.items()}


def score_benchmarks(cfg, ctx, bench, criterion: str = "max_episode") -> list[dict]:
    """criterion: max_episode (v1.0, pre-rejestracja: najlepszy epizod dowolnego obiektu) albo damaged_asset
    (v1.1: najlepszy epizod nad obiektem uszkodzonym w tym incydencie)."""
    alert = cfg["thresholds"]["alert"]
    out = []
    for bid, meta, tr, pctx, eps in bench:
        evals = [(ep, ev) for ep, ev in zip(eps, [x for x in episode_scores(Prepared(meta, tr, pctx, eps), cfg, None, ctx)])]
        damaged = []
        for d in meta["damaged"]:
            target = d.get("asset_id") or d.get("line_id")
            fail = iso_ts(d["failure_utc"])
            mine = [(ep, ev) for ep, ev in evals if ep.asset_id == target]
            if not mine:
                k = pctx.near.get(target)
                damaged.append({"asset": target, "failure_utc": d["failure_utc"], "episode": None,
                                "note": "no episode inside the buffer of this asset" + ("" if k is not None else " (track never within the buffer)")})
                continue
            ep, ev = max(mine, key=lambda x: x[1]["score"])
            tc = closest_time(tr, pctx, ep)
            damaged.append({
                "asset": target, "failure_utc": d["failure_utc"], "episode_score": r(ev["score"]),
                "closest_approach_utc": utc(tc), "offset_closest_vs_failure_min": r((tc - fail) / 60, 1),
                "episode_start_utc": utc(ep.t_start), "episode_end_utc": utc(ep.t_end),
                "failure_within_episode": ep.t_start <= fail <= ep.t_end,
            })
        if evals:
            ep, ev = max(evals, key=lambda x: (x[1]["score"], x[1]["dims"]["behavior"]))
            failures = [iso_ts(d["failure_utc"]) for d in meta["damaged"] if (d.get("asset_id") or d.get("line_id")) == ep.asset_id]
            tc = closest_time(tr, pctx, ep)
            best = {
                "asset": ep.asset_id, "score": r(ev["score"]), "dimensions": {k: r(v) for k, v in ev["dims"].items()},
                "start_utc": utc(ep.t_start), "end_utc": utc(ep.t_end), "closest_approach_utc": utc(tc),
                "min_dist_m": r(ep.min_dist_m, 1), "distance_km": r(ep.distance_km, 2),
                "asset_is_damaged": bool(failures),
                "offset_closest_vs_failure_min": r((tc - failures[0]) / 60, 1) if failures else None,
                "features": feature_report(ev["features"]),
                "baseline": ev["diag"]["baseline"], "depth_median_m": r(ev["diag"]["depth_median_m"], 1),
                "anchor_reach_m": ev["diag"]["anchor_reach_m"],
            }
            computable = [k for k, f in ev["features"].items() if f.value is not None]
        else:
            best, computable = None, []
        dmg = [d for d in damaged if d.get("episode_score") is not None]
        best_dmg = max(dmg, key=lambda d: d["episode_score"]) if dmg else None
        pass_max = bool(best and best["score"] >= alert)
        pass_dmg = bool(best_dmg and best_dmg["episode_score"] >= alert)
        out.append({
            "id": bid, "name": meta.get("name"), "ship_type": meta.get("ship_type"), "length_m": meta.get("length_m"),
            "reconstructed": True, "n_points": tr.n, "n_episodes": len(evals), "max_episode": best,
            "features_computed": computable,
            "features_null": {k: f["null_reason"] for k, f in (best["features"] if best else {}).items() if f["value"] is None},
            "damaged_assets": damaged,
            "damaged_best": {"asset": best_dmg["asset"], "score": best_dmg["episode_score"]} if best_dmg else None,
            "pass_max_episode": pass_max,
            "pass_damaged_asset": pass_dmg,
            "criterion": criterion,
            "pass": pass_dmg if criterion == "damaged_asset" else pass_max,
        })
    return out


# ── ruch normalny ────────────────────────────────────────────────
def trap_membership(prepared: list[Prepared]) -> dict[str, dict[str, bool]]:
    """Czy którykolwiek punkt statku leży w strefie danego typu (wszystkie typy z traps.geojson, także TSS/tory)."""
    doc = json.loads((DATA / "traps.geojson").read_text(encoding="utf-8"))
    geoms, types = [], []
    for f in doc["features"]:
        if f.get("geometry"):
            geoms.append(shape(f["geometry"]))
            types.append(f["properties"]["trap_type"])
    tree = shapely.STRtree(geoms)
    out = {}
    for p in prepared:
        pts = shapely.points(p.tr.lon, p.tr.lat)
        _, idx = tree.query(pts, predicate="within")
        found = {types[i] for i in set(idx.tolist())}
        out[p.vessel["id"]] = {g: any(t in found for t in ts) for g, ts in TRAP_GROUPS.items()}
    return out


def false_alerts(prepared, cfg, fleet, ctx) -> tuple[int, int, int, list[float]]:
    alert = cfg["thresholds"]["alert"]
    scores, vessels_alert = [], 0
    for p in prepared:
        s = [ev["score"] for ev in episode_scores(p, cfg, fleet, ctx)]
        scores += s
        vessels_alert += any(x >= alert for x in s)
    n = sum(x >= alert for x in scores)
    return n, len(scores), vessels_alert, scores


# ── wrażliwość ───────────────────────────────────────────────────
def get_path(d, path):
    for k in path.split("."):
        d = d[k]
    return d


def set_path(d, path, v):
    ks = path.split(".")
    for k in ks[:-1]:
        d = d[k]
    d[ks[-1]] = v


ORDERED = [("thresholds.alert", "thresholds.high"), ("proximity.full_m", "proximity.zero_m"),
           ("heading_divergence.lo_deg", "heading_divergence.hi_deg"), ("slow_distance.lo_km", "slow_distance.hi_km"),
           ("speed_jitter.lo_kn", "speed_jitter.hi_kn")]
BAND = ["speed_drop.band.lo_zero", "speed_drop.band.lo_full", "speed_drop.band.hi_full", "speed_drop.band.hi_zero"]


def perturb(cfg, mc, rng):
    c = copy.deepcopy(cfg)
    for p in mc["weight_paths"]:
        set_path(c, p, get_path(cfg, p) * rng.uniform(1 - mc["weight_frac"], 1 + mc["weight_frac"]))
    for p in mc["threshold_paths"]:
        set_path(c, p, get_path(cfg, p) * rng.uniform(1 - mc["threshold_frac"], 1 + mc["threshold_frac"]))
    # zachowaj kolejność progów (lo < hi), żeby zaburzenie nie odwracało funkcji pożądania
    for a, b in ORDERED:
        lo, hi = sorted((get_path(c, a), get_path(c, b)))
        set_path(c, a, lo)
        set_path(c, b, hi)
    for p, v in zip(BAND, sorted(get_path(c, p) for p in BAND)):
        set_path(c, p, v)
    return c


def sensitivity(cfg, mc, runs, ctx, bench, prepared, fleet, criterion="max_episode") -> dict:
    rng = np.random.default_rng(mc["seed"])
    stay = Counter()
    rates, alerts = [], []
    for i in range(runs):
        c = perturb(cfg, mc, rng)
        for b in score_benchmarks(c, ctx, bench, criterion):
            stay[b["id"]] += b["pass"]
        n, m, _, _ = false_alerts(prepared, c, fleet, ctx)
        rates.append(n / m if m else 0.0)
        alerts.append(c["thresholds"]["alert"])
        if (i + 1) % 20 == 0:
            print(f"[validation] Monte Carlo {i + 1}/{runs}", file=sys.stderr)
    a = np.asarray(rates)
    return {
        "runs": runs, "seed": mc["seed"], "weight_frac": mc["weight_frac"], "threshold_frac": mc["threshold_frac"],
        "weight_paths": mc["weight_paths"], "threshold_paths": mc["threshold_paths"],
        "benchmark_above_threshold_share": {k: r(v / runs, 3) for k, v in sorted(stay.items())},
        "false_alert_rate": {"min": r(a.min()), "p5": r(np.percentile(a, 5)), "median": r(np.median(a)),
                             "p95": r(np.percentile(a, 95)), "max": r(a.max())},
        "alert_threshold_range": [r(min(alerts)), r(max(alerts))],
    }


# ── analizy dodatkowe (v1.1 raportu; liczone dla każdej wersji configu) ──
def feature_count_table(evs: list[dict], cfg) -> list[dict]:
    """Epizody wg liczby policzonych cech zachowania (0-4) i rozkład ich wyników."""
    alert, high = cfg["thresholds"]["alert"], cfg["thresholds"]["high"]
    groups: dict[int, list[float]] = {k: [] for k in range(len(FEATURE_IDS) + 1)}
    for ev in evs:
        groups[len(FEATURE_IDS) - len(ev["behavior_null_features"])].append(ev["score"])
    out = []
    for k, sc in groups.items():
        a = np.asarray(sc, dtype=float)
        out.append({"n_features": k, "n": int(a.size),
                    **({"median": r(np.median(a)), "p90": r(np.percentile(a, 90)), "max": r(a.max()),
                        "n_above_alert": int((a >= alert).sum()), "n_above_high": int((a >= high).sum())} if a.size else {})})
    return out


def asset_lengths_km(ctx) -> dict[str, float]:
    """Długość linii każdego obiektu (km, EPSG:3035); linie jednego obiektu sumujemy."""
    out: dict[str, float] = {}
    for aid, g in zip(ctx.asset_ids, ctx._asset_geoms):
        out[aid] = out.get(aid, 0.0) + float(g.length) / 1000.0
    return out


def alerts_per_asset(prepared, evs_by_vessel, cfg, ctx, hours: float) -> dict:
    """Metryka operatora: alerty (epizody >= próg) na 100 km kabla na dobę, osobno dla obiektów z rejestru."""
    alert, high = cfg["thresholds"]["alert"], cfg["thresholds"]["high"]
    lengths = asset_lengths_km(ctx)
    days = hours / 24.0
    per: dict[str, dict] = {}
    for p in prepared:
        for ev in evs_by_vessel[p.vessel["id"]]:
            aid = ev["episode"].asset_id
            d = per.setdefault(aid, {"episodes": 0, "alerts": 0, "high": 0, "vessels": set()})
            d["episodes"] += 1
            if ev["score"] >= alert:
                d["alerts"] += 1
                d["vessels"].add(p.vessel["id"])
            d["high"] += ev["score"] >= high
    rows = []
    for aid in sorted(ctx.registry_ids):
        d = per.get(aid, {"episodes": 0, "alerts": 0, "high": 0, "vessels": set()})
        km = lengths.get(aid, 0.0)
        rows.append({"asset": aid, "name": ctx.asset_names.get(aid), "length_km": r(km, 1), "episodes": d["episodes"],
                     "alerts": d["alerts"], "high": d["high"], "vessels_alerted": len(d["vessels"]),
                     "alerts_per_100km_day": r(d["alerts"] / (km / 100.0) / days, 2) if km and days else None})
    others = [a for a in per if a not in ctx.registry_ids]
    km_o = sum(v for a, v in lengths.items() if a not in ctx.registry_ids)
    n_o = sum(per[a]["alerts"] for a in others)
    return {"days": r(days, 3), "registry": rows,
            "other_lines": {"n_lines_with_episodes": len(others), "length_km": r(km_o, 1), "alerts": n_o,
                            "alerts_per_100km_day": r(n_o / (km_o / 100.0) / days, 3) if km_o and days else None}}


def zone_alert_breakdown(prepared, results, evs_by_vessel, membership, cfg) -> dict:
    """Skąd alerty u statków, które przeszły przez TSS/tor albo podejście do portu: czy alarmujący epizod
    leży w strefie, czy zachowanie zostało zmierzone i która cecha je podniosła."""
    alert = cfg["thresholds"]["alert"]
    doc = json.loads((DATA / "traps.geojson").read_text(encoding="utf-8"))
    geoms = {g: [shape(f["geometry"]) for f in doc["features"] if f.get("geometry") and f["properties"]["trap_type"] in ts]
             for g, ts in TRAP_GROUPS.items()}
    trees = {g: shapely.STRtree(v) for g, v in geoms.items() if v}
    out = {}
    by_id = {p.vessel["id"]: p for p in prepared}
    for g in ("tss_fairway", "port_approach"):
        ids = [v for v, m in membership.items() if m[g] and results[v]["score"] >= alert]
        c = Counter()
        classes = Counter()
        examples = []
        for vid in ids:
            p = by_id[vid]
            evs = evs_by_vessel[vid]
            if not evs:
                # wynik statku bez epizodu (np. jeden raport w buforze, poniżej episode.min_points)
                c["no_episode"] += 1
                classes[p.tr.ship_class] += 1
                examples.append({"vessel": vid, "name": p.vessel.get("name"), "ship_class": p.tr.ship_class, "score": results[vid]["score"],
                                 "asset": None, "episode_in_zone": None, "behaviour_measured": False, "speed_drop": None,
                                 "baseline": None, "sog_median_kn": None})
                continue
            ev = max(evs, key=lambda e: e["score"])
            ep = ev["episode"]
            pts = shapely.points(p.tr.lon[ep.i0:ep.i1 + 1], p.tr.lat[ep.i0:ep.i1 + 1])
            inside = g in trees and len(trees[g].query(pts, predicate="within")[0]) > 0
            c["episode_in_zone" if inside else "episode_outside_zone"] += 1
            measured = len(ev["behavior_null_features"]) < len(FEATURE_IDS)
            c["behaviour_measured" if measured else "behaviour_all_null"] += 1
            des = ev["desirability"]
            if (des.get("speed_drop") or 0) >= 0.5:
                c["speed_drop_desirability_ge_0.5"] += 1
            if (des.get("slow_distance") or 0) >= 0.5:
                c["slow_distance_desirability_ge_0.5"] += 1
            src = (ev["diag"]["baseline"] or {}).get("source")
            c[f"baseline_{src or 'none'}"] += 1
            c["depth_known" if ev["diag"]["depth_median_m"] is not None else "depth_unknown"] += 1
            classes[p.tr.ship_class] += 1
            examples.append({"vessel": vid, "name": p.vessel.get("name"), "ship_class": p.tr.ship_class, "score": r(ev["score"]),
                             "asset": ep.asset_id, "episode_in_zone": inside, "behaviour_measured": measured,
                             "speed_drop": r(ev["features"]["speed_drop"].value), "baseline": src,
                             "sog_median_kn": r(ev["diag"]["sog_median_kn"], 1)})
        examples.sort(key=lambda e: -e["score"])
        out[g] = {"vessels_above_alert": len(ids), "counts": dict(c), "ship_classes": dict(classes), "top": examples[:5]}
    return out


# ── raport ───────────────────────────────────────────────────────
def markdown(rep: dict) -> str:
    fc, snap, fa, sens = rep["frozen_config"], rep["snapshot"], rep["false_alert_rate"], rep["sensitivity"]
    n_pass = sum(b["pass"] for b in rep["benchmarks"])
    L = [
        f"# Raport walidacji Cable Risk Score (config {rep['frozen_config']['version']})",
        "",
        f"Wygenerowano: {rep['generated_utc']} przez `scripts/validation/run_validation.py`. Wszystkie liczby pochodzą z tego skryptu.",
        "",
        "## Podsumowanie (EN, do prezentacji)",
        "",
        f"- {rep['summary']['benchmarks']}",
        f"- {rep['summary']['false_alerts']}",
        "",
        "3 incydenty i jedno nagranie ruchu to za mało na miary skuteczności; raport podaje tylko zgodność i liczby alarmów.",
        "",
        "## Zamrożony config",
        "",
        f"- Wersja `{fc['version']}`, `frozen: true`, commit `{fc['commit']}`.",
        f"- Próg alertu {fc['alert']}, próg wysoki {fc['high']}.",
        "",
        "## Snapshot ruchu normalnego",
        "",
        f"- Źródło: {snap['source']} (`synthetic: {str(snap['synthetic']).lower()}`).",
        f"- Nagranie: {snap.get('recorded_start_utc')} – {snap.get('recorded_end_utc')} UTC, {snap['hours']} h, luki: {snap.get('gaps')}.",
        f"- Statki: {snap['vessels']}, epizody nad obiektami: {snap['episodes']}. Gęstość śladów: {snap['density']}.",
        "",
        "## Benchmarki (ślady odtworzone z raportów, nie nagrany AIS)",
        "",
        f"Kryterium zgodności w tej wersji: **{'wynik nad uszkodzonym obiektem' if rep['benchmark_criterion'] == 'damaged_asset' else 'najwyższy wynik epizodu (dowolny obiekt), jak w pre-rejestracji v1.0'}** ≥ próg alertu. "
        "Tabela podaje oba warianty.",
        "",
        "| Benchmark | Wynik nad uszkodzonym obiektem | Maks. wynik (obiekt, uszkodzony?) | Cechy policzone (maks.) | Cechy null (powód) | Zgodny (kryterium wersji) |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for b in rep["benchmarks"]:
        m = b["max_episode"] or {}
        db = b.get("damaged_best") or {}
        nulls = ", ".join(f"{k} ({v})" for k, v in b["features_null"].items()) or "—"
        L.append(f"| {b['name']} | {db.get('score', '—')} ({db.get('asset', 'brak epizodu')}) | {m.get('score')} ({m.get('asset')}, "
                 f"{'tak' if m.get('asset_is_damaged') else 'nie'}) | {', '.join(b['features_computed']) or '—'} | {nulls} | "
                 f"{'tak' if b['pass'] else 'nie'} |")
    L += ["", "Epizody nad każdym uszkodzonym obiektem (przesunięcie = najbliższe podejście minus czas awarii ze źródła):", ""]
    for b in rep["benchmarks"]:
        for d in b["damaged_assets"]:
            if d.get("episode_score") is None:
                L.append(f"- {b['name']} / {d['asset']}: {d['note']}.")
            else:
                L.append(f"- {b['name']} / {d['asset']}: wynik {d['episode_score']}, podejście {d['closest_approach_utc']}, "
                         f"przesunięcie {d['offset_closest_vs_failure_min']:+.0f} min, awaria w epizodzie: {'tak' if d['failure_within_episode'] else 'nie'}.")
    L += [
        "",
        f"Na śladach odtworzonych da się policzyć tylko cechy, które nie wymagają gęstego AIS ani kursu dziobu: "
        f"`heading_divergence` i `speed_jitter` mają zawsze `null_reason = reconstructed_track`. Zgodne wg kryterium wersji: {n_pass}/3.",
        "",
        "## Wyprzedzenie alertu (lead time)",
        "",
        "Odtwarzanie przyczynowe: ślad obcinamy do każdej chwili t ≤ chwila awarii i liczymy wynik tym samym silnikiem "
        "(bez danych z przyszłości, także bez bazy prędkości „po epizodzie”). Lead time = awaria minus pierwsza chwila, "
        "w której trwający epizod nad uszkodzonym obiektem ma wynik ≥ progu alertu. Skrypt: `scripts/validation/lead_time.py`.",
        "",
        "| Benchmark | Obiekt | Awaria (UTC) | Wynik | Lead time | Cechy zachowania w chwili alertu |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for x in rep.get("lead_time", []):
        if x["status"] == "alert_before_failure":
            feats = ", ".join(x["behaviour_features_at_alert"]) or "brak (tylko geometria)"
            L.append(f"| {x['name']} | {x['asset']} | {x['failure_utc']} | alert {x['alert_t']} ({x['score_at_alert']}) | {x['lead_min']:.0f} min | {feats} |")
        elif x["status"] == "no_alert_before_failure":
            L.append(f"| {x['name']} | {x['asset']} | {x['failure_utc']} | maks. przed awarią {x['max_score_before_failure']} | brak alertu | — |")
        else:
            L.append(f"| {x['name']} | {x['asset']} | {x['failure_utc']} | ślad poza buforem | — | — |")
    L += [
        "",
        "Ślady benchmarków są odtworzone (punkt w chwili i miejscu awarii z konstrukcji), więc lead time jest orientacyjny.",
        "",
        "## Strefy normalnego ruchu (pułapki)",
        "",
        "Statek liczy się do strefy, gdy którykolwiek jego punkt leży w jej obrysie. Wynik = wynik statku (najlepszy epizod).",
        "",
        "| Strefa | Statki | Mediana | p90 | Maks. | Powyżej progu |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for g, d in rep["traps"].items():
        if d["n"]:
            L.append(f"| {g} | {d['n']} | {d['median']} | {d['p90']} | {d['max']} | {d['n_above_alert']} ({d['share_above_alert']:.1%}) |")
        else:
            L.append(f"| {g} | 0 | — | — | — | — |")
    f = rep["fishing"]
    L += [
        "",
        f"Kutry rybackie: {f['n']}, z epizodem nad obiektem {f['with_episode']}, z kategorią `accidental_risk` {f['accidental_risk']} "
        f"({f['share_accidental_risk_of_with_episode']} spośród tych z epizodem). Kategoria wymaga epizodu (`category.require_episode`).",
        "",
        "## Fałszywe alarmy w ruchu normalnym",
        "",
        f"{fa['n_alert_episodes']} epizodów z wynikiem ≥ {fc['alert']} na {fa['n_episodes']} epizodów statków nad obiektami "
        f"w {fa['hours']} h nagrania ({fa['share']:.1%}); {fa['vessels_with_alert']} statków ma co najmniej jeden taki epizod. "
        "Zakładamy, że w tym nagraniu nie było incydentu, więc każdy alarm traktujemy jako fałszywy (górne oszacowanie).",
        "",
        f"Klasy AIS oceniane: {', '.join(snap.get('ais_classes_scored', ['A']))}; statki wg klasy: {snap.get('vessels_by_ais_class')}. "
        f"Głębokość EMODnet znana w {rep['depth_known_episodes']['n']} z {rep['depth_known_episodes']['of']} epizodów.",
        "",
        f"Rozkład wyników epizodów: {fa['episode_scores']}.",
        f"Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna {rep['diagnostics']['behavior_all_null_value']}): "
        f"{rep['diagnostics']['episodes_behavior_all_null']} z {fa['n_episodes']}; z nich powyżej progu: {rep['diagnostics']['episodes_behavior_all_null_above_alert']}.",
        "",
        "### Liczba policzonych cech zachowania a wynik",
        "",
        "| Cechy policzone | Epizody | Mediana | p90 | Maks. | ≥ alert | ≥ high |",
        "| --- | --- | --- | --- | --- | --- | --- |",
        *[f"| {x['n_features']} | {x['n']} | {x.get('median', '—')} | {x.get('p90', '—')} | {x.get('max', '—')} | {x.get('n_above_alert', 0)} | {x.get('n_above_high', 0)} |"
          for x in rep["behaviour_feature_count"]],
        "",
        "### Metryka operatora: alerty na 100 km kabla na dobę",
        "",
        *(([f"Nagranie = {rep['alerts_per_asset']['days']} doby. Alert = epizod z wynikiem ≥ {fc['alert']}; „high” = ≥ {fc['high']}. Długość = długość linii obiektu w `cables.geojson` (cała trasa).", "",
            "| Obiekt | Długość km | Epizody | Alerty | High | Statki z alertem | Alerty / 100 km / doba |", "| --- | --- | --- | --- | --- | --- | --- |"]
           + [f"| {x['name'] or x['asset']} | {x['length_km']} | {x['episodes']} | {x['alerts']} | {x['high']} | {x['vessels_alerted']} | {x['alerts_per_100km_day']} |"
              for x in rep["alerts_per_asset"]["registry"] if x["length_km"]]
           + ["", "Bez linii w `cables.geojson` (nie liczymy): " + (", ".join(x["asset"] for x in rep["alerts_per_asset"]["registry"] if not x["length_km"]) or "—") + "."]
           + ["", f"Pozostałe linie (poza rejestrem, {rep['alerts_per_asset']['other_lines']['n_lines_with_episodes']} z epizodami, razem "
              f"{rep['alerts_per_asset']['other_lines']['length_km']} km): {rep['alerts_per_asset']['other_lines']['alerts']} alertów, "
              f"{rep['alerts_per_asset']['other_lines']['alerts_per_100km_day']} na 100 km na dobę."])
          if rep.get("alerts_per_asset") else ["Brak prawdziwego nagrania: metryki nie liczymy."]),
        "",
        "### Skąd alerty w torach (TSS) i przy podejściach do portów",
        "",
        "Statek należy do strefy, gdy którykolwiek jego punkt leży w obrysie; alarmujący epizod może leżeć gdzie indziej na trasie. "
        "Podejście do portu zeruje wynik tylko wtedy, gdy mediana odległości epizodu od strefy wynosi 0, więc statek, który wpłynął do portu, może mieć alert z epizodu sprzed wejścia.",
        "",
        *[line for g, z in rep["zone_alerts"].items() for line in (
            f"- **{g}**: {z['vessels_above_alert']} statków z wynikiem ≥ {fc['alert']}. Alarmujący epizod w strefie: {z['counts'].get('episode_in_zone', 0)}, poza nią: "
            f"{z['counts'].get('episode_outside_zone', 0)}, statek bez epizodu (wynik z najbliższego punktu): {z['counts'].get('no_episode', 0)}. Zachowanie zmierzone: {z['counts'].get('behaviour_measured', 0)}, bez żadnej cechy: {z['counts'].get('behaviour_all_null', 0)}. "
            f"speed_drop ≥ 0.5 pożądania: {z['counts'].get('speed_drop_desirability_ge_0.5', 0)}, slow_distance ≥ 0.5: {z['counts'].get('slow_distance_desirability_ge_0.5', 0)}. "
            f"Baza prędkości: {', '.join(f'{k[9:]} {v}' for k, v in z['counts'].items() if k.startswith('baseline_'))}. Głębokość znana: {z['counts'].get('depth_known', 0)}. "
            f"Klasy statków: {z['ship_classes']}.",
            "  Najwyższe: " + "; ".join(f"{e['name']} ({e['ship_class']}) {e['score']} nad {e['asset']}, epizod {'brak' if e['episode_in_zone'] is None else 'w strefie' if e['episode_in_zone'] else 'poza strefą'}, "
                                        f"SOG {e['sog_median_kn']} kn, speed_drop {e['speed_drop']} (baza {e['baseline']})" for e in z["top"]) + ".")],
        "",
        "## Wrażliwość (Monte Carlo)",
        "",
        f"{sens['runs']} przebiegów (seed {sens['seed']}): wagi ×U(1 ± {sens['weight_frac']}), progi ×U(1 ± {sens['threshold_frac']}), "
        "kolejność progów zachowana. Lista parametrów w `config/validation.json`.",
        "",
        "| Benchmark | Odsetek przebiegów zgodnych (kryterium wersji) |",
        "| --- | --- |",
    ]
    for k, v in sens["benchmark_above_threshold_share"].items():
        L.append(f"| {k} | {v:.1%} |")
    fr = sens["false_alert_rate"]
    L += [
        "",
        f"Odsetek fałszywych alarmów: min {fr['min']:.1%}, p5 {fr['p5']:.1%}, mediana {fr['median']:.1%}, p95 {fr['p95']:.1%}, maks. {fr['max']:.1%} "
        f"(próg alertu w przebiegach {sens['alert_threshold_range'][0]}–{sens['alert_threshold_range'][1]}).",
        "",
        "## Ograniczenia i parametry do przemyślenia",
        "",
    ]
    L += [f"- {s}" for s in rep["concerns"]]
    return "\n".join(L) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--runs", type=int, default=None)
    ap.add_argument("--config", type=Path, default=CONFIG_PATH)
    a = ap.parse_args(argv)
    cfg_path = a.config.resolve()
    cfg_rel = cfg_path.relative_to(ROOT).as_posix()
    cfg = load_config(cfg_path)
    commit = check_frozen(cfg, cfg_rel)
    default_cfg = cfg_path == CONFIG_PATH.resolve()
    suffix = "" if default_cfg else f"_v{'.'.join(cfg['version'].split('.')[:2])}"
    out_json = DATA / f"validation_report{suffix}.json"
    out_md = ROOT / "docs" / f"VALIDATION_REPORT{suffix}.md"
    vcfg = load_validation_cfg()
    mc = vcfg["monte_carlo"]
    criterion = vcfg.get("benchmark_criterion", {}).get(cfg["version"], "max_episode")
    alert = cfg["thresholds"]["alert"]
    ctx = load_context(cfg)

    bench = prepare_benchmarks(cfg, ctx, DATA / "tracks" / "benchmarks.json")
    benchmarks = score_benchmarks(cfg, ctx, bench, criterion)
    leads = [{k: (utc(v) if k.endswith("_t") else r(v, 1) if k == "lead_min" else r(v) if isinstance(v, float) else v)
              for k, v in x.items()} for x in lead_times(cfg, ctx, bench)]

    long_rec = NT_TRACKS.exists() and NT_DECK.exists() and NT_SUMMARY.exists()
    summary_path = NT_SUMMARY if long_rec else DATA / "ais_snapshot_summary.json"
    ais = json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.exists() else None
    real = bool(ais and ais.get("status") == "ok" and (long_rec or FULL_TRACKS.exists()))
    if long_rec:
        tracks_path, deck_path = NT_TRACKS, NT_DECK
    else:
        tracks_path, deck_path = (FULL_TRACKS if real else DATA / "tracks" / "snapshot.json"), DATA / "alerts_deck.json"
    prepared, fleet, tracks, deck = prepare_snapshot(cfg, ctx, tracks_path, deck_path)
    if real and deck.get("synthetic"):
        raise SystemExit("[validation] alerts_deck.json jest syntetyczny, a podsumowanie AIS mówi o prawdziwym nagraniu")
    hours = ais["hours_covered"] if real else round((iso_ts(deck["snapshot_utc"]) - iso_ts(deck["window_start_utc"])) / 3600, 3)

    results = {p.vessel["id"]: vessel_result(p, cfg, fleet, ctx, synthetic=not real) for p in prepared}
    n_alert, n_ep, v_alert, ep_scores = false_alerts(prepared, cfg, fleet, ctx)
    evs_by_vessel = {p.vessel["id"]: episode_scores(p, cfg, fleet, ctx) for p in prepared}
    all_evs = [ev for evs in evs_by_vessel.values() for ev in evs]
    n_depth_known = sum(ev["diag"]["depth_median_m"] is not None for ev in all_evs)

    # diagnostyka: epizody bez żadnej policzonej cechy zachowania
    all_null = all_null_above = all_null_high = 0
    null_reasons = Counter()
    for p in prepared:
        for ev in evs_by_vessel[p.vessel["id"]]:
            for k, f in ev["features"].items():
                null_reasons[f"{k}:{f.null_reason or 'computed'}"] += 1
            if len(ev["behavior_null_features"]) == 4:
                all_null += 1
                all_null_above += ev["score"] >= alert
                all_null_high += ev["score"] >= cfg["thresholds"]["high"]

    membership = trap_membership(prepared)
    traps = {g: dist([results[v]["score"] for v, m in membership.items() if m[g]], alert) for g in TRAP_GROUPS}
    fishing = [p for p in prepared if p.tr.ship_class == "fishing" or p.tr.ais_type_code == 30]
    fish_ep = [p for p in fishing if p.episodes]
    fish_acc = sum(results[p.vessel["id"]]["category"] == "accidental_risk" for p in fishing)

    feat_table = feature_count_table(all_evs, cfg)
    per_asset = alerts_per_asset(prepared, evs_by_vessel, cfg, ctx, ais["hours_covered"] if real else 0.0) if real else None
    zones = zone_alert_breakdown(prepared, results, evs_by_vessel, membership, cfg)
    by_class = dict(Counter(p.vessel.get("ais_class", "A") for p in prepared))

    runs = a.runs or mc["runs"]
    sens = sensitivity(cfg, mc, runs, ctx, bench, prepared, fleet, criterion)

    n_pass = sum(b["pass"] for b in benchmarks)
    density = dict(Counter(p.tr.density for p in prepared))
    concerns = []
    if all_null_above and cfg["behavior"].get("all_null_score_cap") == "below_high":
        concerns.append(
            f"behavior.all_null_score_cap = below_high: {all_null_above} of {n_alert} alert episodes have no computable behaviour feature; "
            f"they are capped below high ({all_null_high} reach high), so they appear as medium alerts on proximity and anchor reach alone."
        )
    elif all_null_above:
        concerns.append(
            f"behavior.all_null_value = {cfg['behavior']['all_null_value']}: an episode with no computable behaviour feature still scores "
            f"(1·1·{cfg['behavior']['all_null_value']}·1)^(1/4) = {(cfg['behavior']['all_null_value']) ** 0.25:.3f} over a cable within anchor reach, "
            f"above both alert ({alert}) and high ({cfg['thresholds']['high']}). {all_null_above} of {n_alert} alert episodes are of this kind."
        )
    if all_evs and n_depth_known < len(all_evs):
        concerns.append(
            f"EMODnet depth is known for {n_depth_known} of {len(all_evs)} episodes ({n_depth_known / len(all_evs):.1%}; DTM along all registry routes "
            f"plus 3 corridors); elsewhere anchor_reach takes unknown_depth_value = {cfg['anchor_reach']['unknown_depth_value']}."
        )
    if density.get("sparse", 0) > density.get("dense", 0):
        concerns.append(
            f"Most recorded tracks are sparse (density {density}): aisstream.io relays a subset of reports, so speed_jitter and "
            "heading_divergence are mostly null with reason sparse_ais."
        )
    if "B" not in cfg.get("input", {}).get("ais_classes", ["A"]):
        concerns.append("Only Class A PositionReport is used (as specified); Class B reports (small craft, part of fishing fleet) are excluded.")
    zero_off = [f"{b['id']}/{d['asset']}" for b in benchmarks for d in b["damaged_assets"]
                if d.get("offset_closest_vs_failure_min") is not None and abs(d["offset_closest_vs_failure_min"]) < 1]
    if zero_off:
        concerns.append(
            f"Time offsets of ~0 min ({', '.join(zero_off)}) are by construction: the reconstructed tracks place a waypoint at the reported "
            "failure time and position, so the offset is not independent evidence."
        )
    neutral_pass = [b["id"] for b in benchmarks if b["pass"] and not b["features_computed"]]
    if neutral_pass:
        concerns.append(
            f"{', '.join(neutral_pass)} passes only through the neutral behaviour value (no feature computable: no speed baseline on the "
            "reconstructed track), i.e. on proximity and anchor reach alone."
        )
    in_buffer = [x for x in leads if x["status"] != "never_in_buffer"]
    early = [x for x in in_buffer if x["status"] == "alert_before_failure"]
    if len(early) < len(in_buffer) or any(not x["behaviour_features_at_alert"] for x in early):
        concerns.append(
            f"Lead time: only {len(early)} of {len(in_buffer)} damaged-asset episodes reach the alert threshold before the failure time "
            "when the track is cut at each moment (causal replay). "
            + ("speed_drop uses the median SOG of the whole episode, so a sudden slow-down counts only once slow points are the majority of the episode. "
               "As frozen, the score suits post-incident forensics better than early warning."
               if not cfg["speed_drop"].get("window") else
               "speed_drop is measured in trailing windows (speed_drop.window), so the remaining misses come from the reconstructed tracks "
               "(no slow-down before the failure time in the reconstruction).")
        )
    concerns.append("Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.")

    rep = {
        "schema_version": 1,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/validation/run_validation.py",
        "frozen_config": {"version": cfg["version"], "commit": commit, "alert": alert, "high": cfg["thresholds"]["high"]},
        "summary": {
            "benchmarks": (f"Scores consistent with {n_pass} of 3 documented incidents" if n_pass < 3 else "Scores consistent with 3 documented incidents")
            + (f" (score over a damaged asset ≥ alert threshold {alert}; reconstructed tracks)." if criterion == "damaged_asset"
               else f" (max-episode score ≥ alert threshold {alert}; reconstructed tracks)."),
            "false_alerts": f"{n_alert} alerts per {n_ep} vessel-episodes in {hours} hours of normal traffic.",
        },
        "snapshot": {
            "source": ("recorded AIS (aisstream.io), normal-traffic recording" if long_rec else "recorded AIS (aisstream.io)") if real else "synthetic mock",
            "file": summary_path.relative_to(ROOT).as_posix() if real else None,
            "ais_classes_scored": cfg.get("input", {}).get("ais_classes", ["A"]), "vessels_by_ais_class": by_class,
            "synthetic": not real, "snapshot_utc": deck["snapshot_utc"], "hours": hours,
            "recorded_start_utc": ais.get("recorded_start_utc") if real else None,
            "recorded_end_utc": ais.get("recorded_end_utc") if real else None,
            "gaps": ais.get("gaps") if real else None,
            "vessels": len(prepared), "episodes": n_ep, "density": density,
            "note": None if real else "ais_recording_insufficient",
        },
        "benchmarks": benchmarks,
        "lead_time": leads,
        "traps": traps,
        "fishing": {"n": len(fishing), "with_episode": len(fish_ep), "accidental_risk": fish_acc,
                    "share_accidental_risk_of_with_episode": r(fish_acc / len(fish_ep), 3) if fish_ep else None},
        "false_alert_rate": {"n_alert_episodes": n_alert, "n_episodes": n_ep, "share": r(n_alert / n_ep if n_ep else 0),
                             "vessels_with_alert": v_alert, "hours": hours, "episode_scores": dist(ep_scores, alert)},
        "sensitivity": sens,
        "benchmark_criterion": criterion,
        "behaviour_feature_count": feat_table,
        "alerts_per_asset": per_asset,
        "zone_alerts": zones,
        "depth_known_episodes": {"n": n_depth_known, "of": len(all_evs)},
        "diagnostics": {"behavior_all_null_value": cfg["behavior"]["all_null_value"], "episodes_behavior_all_null": all_null,
                        "episodes_behavior_all_null_above_alert": int(all_null_above), "episodes_behavior_all_null_above_high": int(all_null_high), "feature_status_counts": dict(sorted(null_reasons.items()))},
        "concerns": concerns,
    }
    out_json.write_text(json.dumps(rep, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    out_md.write_text(markdown(rep), encoding="utf-8")
    print(f"[validation] {rep['summary']['benchmarks']}")
    print(f"[validation] {rep['summary']['false_alerts']}")
    print(f"[validation] zapisano {out_json.relative_to(ROOT)} i {out_md.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
