#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: walidacja v1.0 i v1.1 obok siebie („pre-registered, then improved”).

Czyta dwa raporty z run_validation.py (te same dane wejściowe, dwa zamrożone configi):
  public/data/validation_report_v1.0.json   config/scoring_config.json      (v1.0, pre-rejestracja)
  public/data/validation_report.json        config/scoring_config_v1.1.json (v1.1, aktywny w aplikacji)
i zapisuje docs/VALIDATION_V1_0_VS_V1_1.md (po polsku, podsumowanie po angielsku). Żadnych nowych obliczeń
wyniku: tylko zestawienie liczb z obu raportów.

Użycie (z katalogu repo, po obu przebiegach run_validation.py):
    python3 scripts/validation/compare_versions.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public" / "data"
A_PATH = DATA / "validation_report_v1.0.json"
B_PATH = DATA / "validation_report.json"
OUT = ROOT / "docs" / "VALIDATION_V1_0_VS_V1_1.md"


def pct(x) -> str:
    return "—" if x is None else f"{x:.1%}"


def lead_cell(x: dict) -> str:
    if x["status"] == "alert_before_failure":
        return f"{x['lead_min']:.0f} min ({x['score_at_alert']})"
    if x["status"] == "no_alert_before_failure":
        return f"brak (maks. {x['max_score_before_failure']})"
    return "poza buforem"


def main() -> int:
    if not (A_PATH.exists() and B_PATH.exists()):
        print("[compare] brak jednego z raportów; uruchom run_validation.py dla obu configów", file=sys.stderr)
        return 1
    a, b = (json.loads(p.read_text(encoding="utf-8")) for p in (A_PATH, B_PATH))
    va, vb = a["frozen_config"]["version"], b["frozen_config"]["version"]
    if a["snapshot"].get("recorded_start_utc") != b["snapshot"].get("recorded_start_utc") or a["snapshot"].get("hours") != b["snapshot"].get("hours"):
        print("[compare] UWAGA: raporty liczone na różnych nagraniach ruchu", file=sys.stderr)
    fa, fb = a["false_alert_rate"], b["false_alert_rate"]
    na = sum(x["pass"] for x in a["benchmarks"])
    nb = sum(x["pass"] for x in b["benchmarks"])
    nda = sum(x.get("pass_damaged_asset", False) for x in a["benchmarks"])
    ndb = sum(x.get("pass_damaged_asset", False) for x in b["benchmarks"])
    early = lambda r: sum(x["status"] == "alert_before_failure" for x in r["lead_time"])  # noqa: E731
    in_buf = lambda r: sum(x["status"] != "never_in_buffer" for x in r["lead_time"])  # noqa: E731
    high_a = sum(x.get("n_above_high", 0) for x in a["behaviour_feature_count"])
    high_b = sum(x.get("n_above_high", 0) for x in b["behaviour_feature_count"])

    L = [
        f"# Walidacja v{va} i v{vb} obok siebie",
        "",
        f"Wygenerowano przez `scripts/validation/compare_versions.py` z `{A_PATH.relative_to(ROOT)}` i `{B_PATH.relative_to(ROOT)}`. "
        "Oba raporty liczy `scripts/validation/run_validation.py` na tych samych danych; tu tylko zestawienie.",
        "",
        "## Historia: pre-registered, then improved (EN, do prezentacji)",
        "",
        f"- v{va} was frozen before its first validation (commit `{a['frozen_config']['commit'][:10]}`) and is kept unchanged.",
        f"- Its validation exposed three weaknesses: speed drop measured over the whole episode (alerts came after the failure), "
        "geometry alone reaching 'high' when no behaviour could be measured, and Class B traffic not scored.",
        f"- v{vb} fixes these and was frozen before its own validation (commit `{b['frozen_config']['commit'][:10]}`), together with the "
        "benchmark waypoints and the stricter criterion (score over the damaged asset).",
        f"- Same data for both: {b['snapshot']['hours']} h of recorded normal traffic ({b['snapshot'].get('recorded_start_utc')} – "
        f"{b['snapshot'].get('recorded_end_utc')}), 3 reconstructed benchmarks.",
        f"- Benchmarks (score over the damaged asset ≥ {b['frozen_config']['alert']}): v{va} {nda} of 3, v{vb} {ndb} of 3. "
        f"Alerts before the failure in causal replay: v{va} {early(a)} of {in_buf(a)}, v{vb} {early(b)} of {in_buf(b)} damaged-asset episodes.",
        f"- Normal traffic: v{va} {fa['n_alert_episodes']} alerts per {fa['n_episodes']} vessel-episodes ({pct(fa['share'])}), "
        f"v{vb} {fb['n_alert_episodes']} per {fb['n_episodes']} ({pct(fb['share'])}); high-priority episodes {high_a} → {high_b}.",
        "",
        "Trzy odtworzone incydenty i jedno nagranie ruchu to za mało na miary skuteczności: porównujemy zgodność i liczby alarmów.",
        "",
        "## Zmiany v1.1",
        "",
    ]
    cfg_b = json.loads((ROOT / "config" / "scoring_config_v1.1.json").read_text(encoding="utf-8"))
    L += [f"- {c}" for c in cfg_b.get("changes_from_previous", [])]
    L += [
        "",
        "## Benchmarki",
        "",
        f"| Benchmark | v{va}: nad uszkodzonym | v{vb}: nad uszkodzonym | v{va}: maks. (obiekt) | v{vb}: maks. (obiekt) | Zgodny v{va} (kryterium {a.get('benchmark_criterion')}) | Zgodny v{vb} (kryterium {b.get('benchmark_criterion')}) |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for x, y in zip(a["benchmarks"], b["benchmarks"]):
        dx, dy = x.get("damaged_best") or {}, y.get("damaged_best") or {}
        mx, my = x["max_episode"] or {}, y["max_episode"] or {}
        L.append(f"| {x['name']} | {dx.get('score', '—')} ({dx.get('asset', '—')}) | {dy.get('score', '—')} ({dy.get('asset', '—')}) | "
                 f"{mx.get('score')} ({mx.get('asset')}) | {my.get('score')} ({my.get('asset')}) | {'tak' if x['pass'] else 'nie'} | {'tak' if y['pass'] else 'nie'} |")
    L += [
        "",
        f"Zgodne wg kryterium własnej wersji: v{va} {na}/3, v{vb} {nb}/3.",
        "",
        "## Wyprzedzenie alertu (odtwarzanie przyczynowe)",
        "",
        f"| Benchmark | Obiekt | Awaria (UTC) | v{va} | v{vb} |",
        "| --- | --- | --- | --- | --- |",
    ]
    for x, y in zip(a["lead_time"], b["lead_time"]):
        L.append(f"| {x['name']} | {x['asset']} | {x['failure_utc']} | {lead_cell(x)} | {lead_cell(y)} |")
    sa, sb = a["sensitivity"], b["sensitivity"]
    L += [
        "",
        "## Ruch normalny: fałszywe alarmy",
        "",
        "| Miara | v" + va + " | v" + vb + " |",
        "| --- | --- | --- |",
        f"| Oceniane klasy AIS | {', '.join(a['snapshot'].get('ais_classes_scored', ['A']))} | {', '.join(b['snapshot'].get('ais_classes_scored', ['A']))} |",
        f"| Statki | {a['snapshot']['vessels']} | {b['snapshot']['vessels']} |",
        f"| Epizody nad obiektami | {fa['n_episodes']} | {fb['n_episodes']} |",
        f"| Epizody ≥ alert | {fa['n_alert_episodes']} ({pct(fa['share'])}) | {fb['n_alert_episodes']} ({pct(fb['share'])}) |",
        f"| Epizody ≥ high | {high_a} | {high_b} |",
        f"| Statki z alertem | {fa['vessels_with_alert']} | {fb['vessels_with_alert']} |",
        f"| Epizody bez cech zachowania ≥ alert | {a['diagnostics']['episodes_behavior_all_null_above_alert']} | {b['diagnostics']['episodes_behavior_all_null_above_alert']} |",
        f"| Epizody bez cech zachowania ≥ high | {a['diagnostics'].get('episodes_behavior_all_null_above_high', '—')} | {b['diagnostics'].get('episodes_behavior_all_null_above_high', '—')} |",
        f"| Monte Carlo: odsetek alarmów (p5 – mediana – p95) | {pct(sa['false_alert_rate']['p5'])} – {pct(sa['false_alert_rate']['median'])} – {pct(sa['false_alert_rate']['p95'])} "
        f"| {pct(sb['false_alert_rate']['p5'])} – {pct(sb['false_alert_rate']['median'])} – {pct(sb['false_alert_rate']['p95'])} |",
    ]
    for k in sorted(set(sa["benchmark_above_threshold_share"]) | set(sb["benchmark_above_threshold_share"])):
        L.append(f"| Monte Carlo: {k} zgodny | {pct(sa['benchmark_above_threshold_share'].get(k))} | {pct(sb['benchmark_above_threshold_share'].get(k))} |")
    L += [
        "",
        "## Liczba policzonych cech zachowania",
        "",
        f"| Cechy | v{va}: epizody / ≥ alert / ≥ high / maks. | v{vb}: epizody / ≥ alert / ≥ high / maks. |",
        "| --- | --- | --- |",
    ]
    for x, y in zip(a["behaviour_feature_count"], b["behaviour_feature_count"]):
        f = lambda z: f"{z['n']} / {z.get('n_above_alert', 0)} / {z.get('n_above_high', 0)} / {z.get('max', '—')}"  # noqa: E731
        L.append(f"| {x['n_features']} | {f(x)} | {f(y)} |")
    L += [
        "",
        "## Metryka operatora: alerty na 100 km kabla na dobę",
        "",
        f"| Obiekt | Długość km | v{va}: alerty (na 100 km/doba) | v{vb}: alerty (na 100 km/doba) |",
        "| --- | --- | --- | --- |",
    ]
    pa = {x["asset"]: x for x in (a.get("alerts_per_asset") or {}).get("registry", [])}
    for y in (b.get("alerts_per_asset") or {}).get("registry", []):
        if not y["length_km"]:
            continue
        x = pa.get(y["asset"], {})
        L.append(f"| {y['name'] or y['asset']} | {y['length_km']} | {x.get('alerts', '—')} ({x.get('alerts_per_100km_day', '—')}) | {y['alerts']} ({y['alerts_per_100km_day']}) |")
    oa, ob = (a.get("alerts_per_asset") or {}).get("other_lines", {}), (b.get("alerts_per_asset") or {}).get("other_lines", {})
    L += [f"| Pozostałe linie | {ob.get('length_km')} | {oa.get('alerts')} ({oa.get('alerts_per_100km_day')}) | {ob.get('alerts')} ({ob.get('alerts_per_100km_day')}) |", ""]
    L += [
        "## Strefy normalnego ruchu: statki z wynikiem ≥ alert",
        "",
        f"| Strefa | v{va} | v{vb} |",
        "| --- | --- | --- |",
    ]
    for g in a["traps"]:
        x, y = a["traps"][g], b["traps"][g]
        L.append(f"| {g} | {x.get('n_above_alert', 0)} z {x['n']} (maks. {x.get('max', '—')}) | {y.get('n_above_alert', 0)} z {y['n']} (maks. {y.get('max', '—')}) |")
    L += ["", f"Szczegóły i rozbiór alarmów w torach i przy portach: [VALIDATION_REPORT_v1.0.md](VALIDATION_REPORT_v1.0.md) (v{va}) i "
          f"[VALIDATION_REPORT.md](VALIDATION_REPORT.md) (v{vb}, aktywny w aplikacji).", ""]
    OUT.write_text("\n".join(L), encoding="utf-8")
    print(f"[compare] zapisano {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
