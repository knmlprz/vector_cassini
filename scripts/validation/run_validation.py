#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: walidacja zamrożonego Cable Risk Score (PROMPT_04, faza 2).

Wejście: config/scoring_config.json (musi mieć frozen = true i być zacommitowany bez zmian),
config/validation.json (parametry Monte Carlo), public/data/tracks/benchmarks.json (ślady odtworzone),
snapshot do oceny ruchu normalnego: data/derived/ais_tracks_full.json + public/data/alerts_deck.json
(prawdziwe nagranie AIS) albo, gdy go brak, mock.

Wyjście: public/data/validation_report.json (angielski, dla UI) i docs/VALIDATION_REPORT.md (po polsku).
Wszystkie liczby w raporcie liczy ten skrypt. Słownictwo: „consistent with N documented incidents”,
„N alerts per M vessel-episodes in H hours of normal traffic”; nigdy „accuracy” ani „detection rate”.

Użycie (z katalogu repo):
    python3 scripts/validation/run_validation.py
    python3 scripts/validation/run_validation.py --runs 20      # szybki przebieg wrażliwości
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

CONFIG_REL = "config/scoring_config.json"
OUT_JSON = DATA / "validation_report.json"
OUT_MD = ROOT / "docs" / "VALIDATION_REPORT.md"
FULL_TRACKS = ROOT / "data" / "derived" / "ais_tracks_full.json"
TRAP_GROUPS = {"anchorage": ["anchorage"], "tss_fairway": ["tss", "fairway"], "wind_farm": ["wind_farm"],
               "port_approach": ["port_approach"], "platform": ["platform"]}


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True).stdout.strip()


def check_frozen(cfg: dict) -> str:
    if not cfg.get("frozen"):
        raise SystemExit(f"[validation] przerywam: {CONFIG_REL} nie ma frozen = true")
    if git("status", "--porcelain", "--", CONFIG_REL):
        raise SystemExit(f"[validation] przerywam: {CONFIG_REL} ma niezacommitowane zmiany")
    commit = git("log", "-1", "--format=%H", "--", CONFIG_REL)
    if not commit:
        raise SystemExit(f"[validation] przerywam: {CONFIG_REL} nie jest zacommitowany")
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


def score_benchmarks(cfg, ctx, bench) -> list[dict]:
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
        out.append({
            "id": bid, "name": meta.get("name"), "ship_type": meta.get("ship_type"), "length_m": meta.get("length_m"),
            "reconstructed": True, "n_points": tr.n, "n_episodes": len(evals), "max_episode": best,
            "features_computed": computable,
            "features_null": {k: f["null_reason"] for k, f in (best["features"] if best else {}).items() if f["value"] is None},
            "damaged_assets": damaged,
            "pass": bool(best and best["score"] >= alert),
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


def sensitivity(cfg, mc, runs, ctx, bench, prepared, fleet) -> dict:
    rng = np.random.default_rng(mc["seed"])
    stay = Counter()
    rates, alerts = [], []
    for i in range(runs):
        c = perturb(cfg, mc, rng)
        for b in score_benchmarks(c, ctx, bench):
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


# ── raport ───────────────────────────────────────────────────────
def markdown(rep: dict) -> str:
    fc, snap, fa, sens = rep["frozen_config"], rep["snapshot"], rep["false_alert_rate"], rep["sensitivity"]
    n_pass = sum(b["pass"] for b in rep["benchmarks"])
    L = [
        "# Raport walidacji Cable Risk Score",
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
        "| Benchmark | Maks. wynik | Obiekt | Uszkodzony? | Przesunięcie vs awaria | Cechy policzone | Cechy null (powód) | Próg |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for b in rep["benchmarks"]:
        m = b["max_episode"] or {}
        nulls = ", ".join(f"{k} ({v})" for k, v in b["features_null"].items()) or "—"
        off = m.get("offset_closest_vs_failure_min")
        L.append(f"| {b['name']} | {m.get('score')} | {m.get('asset')} | {'tak' if m.get('asset_is_damaged') else 'nie'} | "
                 f"{'—' if off is None else f'{off:+.0f} min'} | {', '.join(b['features_computed']) or '—'} | {nulls} | "
                 f"{'powyżej' if b['pass'] else 'poniżej'} |")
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
        f"`heading_divergence` i `speed_jitter` mają zawsze `null_reason = reconstructed_track`. Wynik {n_pass}/3 powyżej progu.",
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
        f"Rozkład wyników epizodów: {fa['episode_scores']}.",
        f"Epizody, w których nie dało się policzyć żadnej cechy zachowania (`behavior` = wartość neutralna {rep['diagnostics']['behavior_all_null_value']}): "
        f"{rep['diagnostics']['episodes_behavior_all_null']} z {fa['n_episodes']}; z nich powyżej progu: {rep['diagnostics']['episodes_behavior_all_null_above_alert']}.",
        "",
        "## Wrażliwość (Monte Carlo)",
        "",
        f"{sens['runs']} przebiegów (seed {sens['seed']}): wagi ×U(1 ± {sens['weight_frac']}), progi ×U(1 ± {sens['threshold_frac']}), "
        "kolejność progów zachowana. Lista parametrów w `config/validation.json`.",
        "",
        "| Benchmark | Odsetek przebiegów powyżej progu |",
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
        "## Ograniczenia i parametry do przemyślenia (niezmienione)",
        "",
    ]
    L += [f"- {s}" for s in rep["concerns"]]
    return "\n".join(L) + "\n"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--runs", type=int, default=None)
    a = ap.parse_args(argv)
    cfg = load_config()
    commit = check_frozen(cfg)
    vcfg = load_validation_cfg()
    mc = vcfg["monte_carlo"]
    alert = cfg["thresholds"]["alert"]
    ctx = load_context(cfg)

    bench = prepare_benchmarks(cfg, ctx, DATA / "tracks" / "benchmarks.json")
    benchmarks = score_benchmarks(cfg, ctx, bench)
    leads = [{k: (utc(v) if k.endswith("_t") else r(v, 1) if k == "lead_min" else r(v) if isinstance(v, float) else v)
              for k, v in x.items()} for x in lead_times(cfg, ctx, bench)]

    summary_path = DATA / "ais_snapshot_summary.json"
    ais = json.loads(summary_path.read_text(encoding="utf-8")) if summary_path.exists() else None
    real = bool(ais and ais.get("status") == "ok" and FULL_TRACKS.exists())
    tracks_path = FULL_TRACKS if real else DATA / "tracks" / "snapshot.json"
    prepared, fleet, tracks, deck = prepare_snapshot(cfg, ctx, tracks_path, DATA / "alerts_deck.json")
    if real and deck.get("synthetic"):
        raise SystemExit("[validation] alerts_deck.json jest syntetyczny, a podsumowanie AIS mówi o prawdziwym nagraniu")
    hours = ais["hours_covered"] if real else round((iso_ts(deck["snapshot_utc"]) - iso_ts(deck["window_start_utc"])) / 3600, 3)

    results = {p.vessel["id"]: vessel_result(p, cfg, fleet, ctx, synthetic=not real) for p in prepared}
    n_alert, n_ep, v_alert, ep_scores = false_alerts(prepared, cfg, fleet, ctx)

    # diagnostyka: epizody bez żadnej policzonej cechy zachowania
    all_null = all_null_above = 0
    null_reasons = Counter()
    for p in prepared:
        for ev in episode_scores(p, cfg, fleet, ctx):
            for k, f in ev["features"].items():
                null_reasons[f"{k}:{f.null_reason or 'computed'}"] += 1
            if len(ev["behavior_null_features"]) == 4:
                all_null += 1
                all_null_above += ev["score"] >= alert

    membership = trap_membership(prepared)
    traps = {g: dist([results[v]["score"] for v, m in membership.items() if m[g]], alert) for g in TRAP_GROUPS}
    fishing = [p for p in prepared if p.tr.ship_class == "fishing" or p.tr.ais_type_code == 30]
    fish_ep = [p for p in fishing if p.episodes]
    fish_acc = sum(results[p.vessel["id"]]["category"] == "accidental_risk" for p in fishing)

    runs = a.runs or mc["runs"]
    sens = sensitivity(cfg, mc, runs, ctx, bench, prepared, fleet)

    n_pass = sum(b["pass"] for b in benchmarks)
    density = dict(Counter(p.tr.density for p in prepared))
    concerns = []
    if all_null_above:
        concerns.append(
            f"behavior.all_null_value = {cfg['behavior']['all_null_value']}: an episode with no computable behaviour feature still scores "
            f"(1·1·{cfg['behavior']['all_null_value']}·1)^(1/4) = {(cfg['behavior']['all_null_value']) ** 0.25:.3f} over a cable within anchor reach, "
            f"above both alert ({alert}) and high ({cfg['thresholds']['high']}). {all_null_above} of {n_alert} alert episodes are of this kind."
        )
    if ctx.depth is not None:
        concerns.append(
            "EMODnet DTM covers only 3 corridors (data/derived/dtm_*.tif); elsewhere anchor_reach takes "
            f"unknown_depth_value = {cfg['anchor_reach']['unknown_depth_value']}."
        )
    if density.get("sparse", 0) > density.get("dense", 0):
        concerns.append(
            f"Most recorded tracks are sparse (density {density}): aisstream.io relays a subset of reports, so speed_jitter and "
            "heading_divergence are mostly null with reason sparse_ais."
        )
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
            "when the track is cut at each moment (causal replay). speed_drop uses the median SOG of the whole episode, so a sudden slow-down "
            "counts only once slow points are the majority of the episode (Eagle S over C-Lion1: slows at 16:32, failure 16:44, alert at ~17:02). "
            "As frozen, the score suits post-incident forensics better than early warning; a windowed speed feature needs a new config version and re-validation."
        )
    concerns.append("Benchmark tracks are reconstructed from public reporting with an uncertainty of up to tens of km, so proximity and timing are approximate.")

    rep = {
        "schema_version": 1,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": "scripts/validation/run_validation.py",
        "frozen_config": {"version": cfg["version"], "commit": commit, "alert": alert, "high": cfg["thresholds"]["high"]},
        "summary": {
            "benchmarks": (f"Scores consistent with {n_pass} of 3 documented incidents" if n_pass < 3 else "Scores consistent with 3 documented incidents")
            + f" (max-episode score ≥ alert threshold {alert}; reconstructed tracks).",
            "false_alerts": f"{n_alert} alerts per {n_ep} vessel-episodes in {hours} hours of normal traffic.",
        },
        "snapshot": {
            "source": "recorded AIS (aisstream.io)" if real else "synthetic mock",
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
        "diagnostics": {"behavior_all_null_value": cfg["behavior"]["all_null_value"], "episodes_behavior_all_null": all_null,
                        "episodes_behavior_all_null_above_alert": int(all_null_above), "feature_status_counts": dict(sorted(null_reasons.items()))},
        "concerns": concerns,
    }
    OUT_JSON.write_text(json.dumps(rep, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    OUT_MD.write_text(markdown(rep), encoding="utf-8")
    print(f"[validation] {rep['summary']['benchmarks']}")
    print(f"[validation] {rep['summary']['false_alerts']}")
    print(f"[validation] zapisano {OUT_JSON.relative_to(ROOT)} i {OUT_MD.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
