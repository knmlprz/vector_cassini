"""
Testy silnika wyniku (scripts/scoring) na syntetycznych śladach. Bez sieci i bez plików danych:
kabel, kotwicowisko i głębokość są zdefiniowane w teście, progi pochodzą z config/scoring_config.json.

    python3 -m unittest discover -s tests/scoring -t . -v
"""
from __future__ import annotations

import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from benchmarks.geo import M_PER_NMI, gc_interpolate, haversine_m, initial_bearing_deg  # noqa: E402
from scoring import PRE_REGISTERED_PATH, ais_classes, load_config, missing_rationale  # noqa: E402
from scoring.context import Context  # noqa: E402
from scoring.features import FEATURE_IDS, FleetBaseline, position_integrity  # noqa: E402
from scoring.score import (  # noqa: E402
    band, behavior_score, evaluate_vessel, geometric_mean, ramp_up,
)
from scoring.trajectories import build_trajectory  # noqa: E402

CFG = load_config(PRE_REGISTERED_PATH)  # v1.0: testy scenariuszy pisane pod pre-rejestrację
CFG11 = load_config(ROOT / "config" / "scoring_config_v1.1.json")
T0 = 1_795_000_000.0  # dowolna chwila odniesienia (unix s)

# Kabel testowy: południk 20°E od 55.0° do 55.3°N. Kotwicowisko nad jego północnym końcem.
CABLE = {"type": "LineString", "coordinates": [[20.0, 54.9], [20.0, 55.3]]}
ANCHORAGE = {"type": "Polygon", "coordinates": [[[19.95, 55.2], [20.05, 55.2], [20.05, 55.3], [19.95, 55.3], [19.95, 55.2]]]}


class SeaStub:
    def __init__(self, hs):
        self.hs = hs

    def hs_at(self, t, lat, lon):
        return self.hs


def make_context(depth_m: float = 40.0, with_trap: bool = True) -> Context:
    return Context(
        assets=[("test-cable", "Test Cable", CABLE)],
        traps=[("trap-1", "anchorage", ANCHORAGE)] if with_trap else [],
        depth=lambda lat, lon: np.full(lat.shape, depth_m),
        registry_ids=["test-cable"],
    )


def legs_track(legs, step_s: float, t0: float = T0, heading_offset: float = 0.0, heading=True):
    """
    legs: [((lat0, lon0), (lat1, lon1), kn), ...] -> rekordy AIS co step_s sekund po ortodromach.
    heading = COG + heading_offset (albo brak, gdy heading=False).
    """
    recs = []
    t = t0
    carry = 0.0  # czas od ostatniego raportu przeniesiony na następny odcinek
    for (a, b, kn) in legs:
        dist = haversine_m(a[0], a[1], b[0], b[1])
        v = kn * M_PER_NMI / 3600.0
        dur = dist / v if v > 0 else 0.0
        cog = initial_bearing_deg(a[0], a[1], b[0], b[1]) if dist > 0 else 0.0
        s = step_s - carry if recs else 0.0
        while s <= dur + 1e-9:
            f = s / dur if dur > 0 else 0.0
            lat, lon = gc_interpolate(a[0], a[1], b[0], b[1], f)
            recs.append({"t": t + s, "lat": lat, "lon": lon, "sog": kn, "cog": cog,
                         "heading": (cog + heading_offset) % 360 if heading else None})
            s += step_s
        carry = dur - (s - step_s)
        t += dur
    return recs


def stationary(p, hours: float, step_s: float, t0: float, sog: float = 0.1):
    return [{"t": t0 + k * step_s, "lat": p[0], "lon": p[1], "sog": sog, "cog": 0.0, "heading": 90.0}
            for k in range(int(hours * 3600 / step_s))]


def run(records, *, ship_class="cargo", length_m=200.0, ctx=None, ais_type_code=None, sea=None, fleet=None, cfg=None):
    cfg = cfg or CFG
    ctx = ctx or make_context()
    snap = max(r["t"] for r in records)
    tr = build_trajectory("test", records, cfg, snapshot_t=snap, ship_class=ship_class,
                          ais_type_code=ais_type_code, length_m=length_m)
    p = ctx.points(tr.lat, tr.lon, cfg["episode"]["buffer_m"])
    return evaluate_vessel(tr, p, cfg, fleet=fleet, sea=sea, asset_names=ctx.asset_names,
                           registry_ids=ctx.registry_ids, synthetic=False)


# Ślad (b): podejście z południowego zachodu (11 kn), 5.5 km wzdłuż kabla ~190 m od niego przy 4.4 kn (-60%), odejście.
DRAG_LEGS = [
    ((54.80, 19.80), (55.00, 20.003), 11.0),
    ((55.00, 20.003), (55.05, 20.003), 4.4),
    ((55.05, 20.003), (55.05, 20.40), 11.0),
]


class TestConfig(unittest.TestCase):
    def test_every_parameter_has_rationale(self):
        self.assertEqual(missing_rationale(CFG), [])

    def test_rationale_tags(self):
        for k, r in CFG["rationale"].items():
            self.assertIn(r["tag"], ("sourced", "assumption"), k)
            self.assertTrue(r["text"].strip(), k)
            if r["tag"] == "sourced":
                self.assertTrue(r.get("url", "").startswith("https://"), f"{k}: sourced bez URL")

    def test_ui_contract_keys_present(self):
        # klucze czytane przez UI i build_mock.ts (ScoringConfigFile w lib/data/contract.ts)
        for k in ("version", "frozen", "floor", "weights", "trap_zeroes_score", "traps", "thresholds"):
            self.assertIn(k, CFG)
        self.assertEqual(set(CFG["weights"]), {"proximity", "anchor_reach", "behavior", "trap_distance"})
        self.assertEqual(set(CFG["features"]), set(FEATURE_IDS))


class TestAggregation(unittest.TestCase):
    def test_geometric_mean_floor(self):
        one_zero = {"proximity": 1, "anchor_reach": 1, "behavior": 0.0, "trap_distance": 1}
        self.assertAlmostEqual(geometric_mean(one_zero, CFG), CFG["floor"] ** 0.25, places=9)
        all_zero = {k: 0.0 for k in one_zero}
        self.assertAlmostEqual(geometric_mean(all_zero, CFG), CFG["floor"], places=9)
        all_one = {k: 1.0 for k in one_zero}
        self.assertAlmostEqual(geometric_mean(all_one, CFG), 1.0, places=9)

    def test_behavior_renormalisation(self):
        w = CFG["behavior"]["feature_weights"]
        d = {"speed_drop": 1.0, "heading_divergence": None, "slow_distance": 0.0, "speed_jitter": None}
        val, nulls = behavior_score(d, CFG)
        self.assertAlmostEqual(val, w["speed_drop"] / (w["speed_drop"] + w["slow_distance"]), places=9)
        self.assertEqual(nulls, ["heading_divergence", "speed_jitter"])

    def test_behavior_all_null_is_neutral(self):
        val, nulls = behavior_score({k: None for k in FEATURE_IDS}, CFG)
        self.assertEqual(val, CFG["behavior"]["all_null_value"])
        self.assertEqual(len(nulls), 4)

    def test_desirability_shapes(self):
        b = CFG["speed_drop"]["band"]
        self.assertEqual(band(0.55, b["lo_zero"], b["lo_full"], b["hi_full"], b["hi_zero"]), 1.0)
        self.assertEqual(band(0.0, b["lo_zero"], b["lo_full"], b["hi_full"], b["hi_zero"]), 0.0)
        self.assertEqual(band(0.95, b["lo_zero"], b["lo_full"], b["hi_full"], b["hi_zero"]), 0.0)
        self.assertAlmostEqual(ramp_up(20, 15, 25), 0.5)


class TestTrajectories(unittest.TestCase):
    def test_cleaning(self):
        recs = [
            {"t": T0 + 60, "lat": 55.0, "lon": 20.0, "sog": 10, "cog": 90, "heading": 511},
            {"t": T0, "lat": 55.0, "lon": 19.99, "sog": 102.3, "cog": 360, "heading": 90},
            {"t": T0, "lat": 55.0, "lon": 19.99, "sog": 10, "cog": 90, "heading": 90},  # duplikat czasu
            {"t": T0 + 10 * 86400, "lat": 55.0, "lon": 20.1, "sog": 10, "cog": 90},  # przyszłość
            {"t": T0 + 120, "lat": 95.0, "lon": 20.1, "sog": 10, "cog": 90},  # zła szerokość
        ]
        tr = build_trajectory("x", recs, CFG, snapshot_t=T0 + 120)
        self.assertEqual(tr.n, 2)
        self.assertTrue(np.all(np.diff(tr.t) > 0))
        self.assertTrue(math.isnan(tr.sog[0]) and math.isnan(tr.cog[0]))
        self.assertTrue(math.isnan(tr.heading[1]))
        self.assertEqual(tr.dropped, {"bad_time": 1, "bad_position": 1, "duplicate_time": 1})

    def test_density(self):
        dense = build_trajectory("d", legs_track(DRAG_LEGS, 10), CFG, snapshot_t=T0 + 86400)
        sparse = build_trajectory("s", legs_track(DRAG_LEGS, 120), CFG, snapshot_t=T0 + 86400)
        recon = build_trajectory("r", legs_track(DRAG_LEGS, 10), CFG, snapshot_t=T0 + 86400, reconstructed=True)
        self.assertEqual((dense.density, sparse.density, recon.density), ("dense", "sparse", "reconstructed"))

    def test_ship_class_from_ais_code(self):
        tr = build_trajectory("f", legs_track(DRAG_LEGS, 60), CFG, snapshot_t=T0 + 86400, ais_type_code=30)
        self.assertEqual(tr.ship_class, "fishing")
        tr = build_trajectory("c", legs_track(DRAG_LEGS, 60), CFG, snapshot_t=T0 + 86400, ais_type_code=71)
        self.assertEqual(tr.ship_class, "cargo")


class TestScenarios(unittest.TestCase):
    def test_a_steady_transit_is_low(self):
        recs = legs_track([((55.1, 19.4), (55.1, 20.6), 12.0)], 10)
        r = run(recs)
        self.assertEqual(r["n_episodes"], 1)
        self.assertLess(r["score"], CFG["thresholds"]["alert"])
        self.assertEqual(r["category"], "routine")
        self.assertLess(r["dimensions"]["behavior"], 0.1)
        self.assertAlmostEqual(r["features"]["speed_drop"]["value"], 0.0, places=2)

    def test_b_speed_drop_over_shallow_cable_is_high(self):
        r = run(legs_track(DRAG_LEGS, 60))
        self.assertGreaterEqual(r["score"], CFG["thresholds"]["high"])
        self.assertEqual(r["category"], "behaviour_anomaly")
        self.assertEqual(r["asset_id"], "test-cable")
        f = r["features"]
        self.assertAlmostEqual(f["speed_drop"]["value"], 0.6, delta=0.02)
        self.assertEqual(f["speed_drop"]["desirability"], 1.0)
        self.assertGreater(f["slow_distance"]["value"], 5.0)
        self.assertEqual(r["baseline"]["source"], "own")
        self.assertTrue(2 <= len(r["explanation_sentences"]) <= 4)

    def test_b_deep_water_lowers_anchor_reach(self):
        r = run(legs_track(DRAG_LEGS, 60), ctx=make_context(depth_m=400.0, with_trap=False))
        self.assertLess(r["dimensions"]["anchor_reach"], 0.1)
        self.assertEqual(r["features"]["slow_distance"]["value"], 0.0)
        self.assertLess(r["score"], CFG["thresholds"]["alert"])

    def test_c_stopped_at_anchorage_is_zero(self):
        approach = legs_track([((55.25, 20.30), (55.25, 20.001), 10.0)], 60)
        stop = stationary((55.25, 20.001), 3, 60, approach[-1]["t"] + 60)
        r = run(approach + stop)
        self.assertTrue(r["in_trap"])
        self.assertEqual(r["trap_type"], "anchorage")
        self.assertEqual(r["score"], 0.0)
        self.assertEqual(r["features"]["speed_drop"]["desirability"], 0.0)  # SOG ~0 = kotwica, nie ciągnięcie
        self.assertEqual(r["dimensions"]["trap_distance"], CFG["floor"])
        self.assertIn("zeroed", r["explanation"])

    def test_d_fishing_slow_over_cable_is_accidental(self):
        zig = [((55.05, 19.99), (55.06, 20.01), 3.0), ((55.06, 20.01), (55.07, 19.99), 3.0),
               ((55.07, 19.99), (55.08, 20.01), 3.0)]
        approach = [((54.95, 19.6), (55.05, 19.99), 3.2)]
        r = run(legs_track(approach + zig, 60), ship_class="fishing", length_m=24)
        self.assertEqual(r["category"], "accidental_risk")
        r2 = run(legs_track(approach + zig, 60), ship_class=None, ais_type_code=30, length_m=24)
        self.assertEqual(r2["category"], "accidental_risk")

    def test_d_fishing_far_from_cable_is_routine(self):
        r = run(legs_track([((55.1, 21.0), (55.2, 21.2), 3.0)], 60), ship_class="fishing", length_m=24)
        self.assertEqual(r["n_episodes"], 0)
        self.assertEqual(r["category"], "routine")

    def test_e_sparse_data_nulls_but_scores(self):
        r = run(legs_track(DRAG_LEGS, 120))
        f = r["features"]
        self.assertIsNone(f["heading_divergence"]["value"])
        self.assertEqual(f["heading_divergence"]["null_reason"], "sparse_ais")
        self.assertIsNone(f["speed_jitter"]["value"])
        self.assertEqual(f["speed_jitter"]["null_reason"], "sparse_ais")
        self.assertEqual(f["heading_divergence"]["basis"], "missing")
        self.assertIn("heading_divergence", r["behavior_null_features"])
        self.assertTrue(0.0 <= r["score"] <= 1.0)
        self.assertGreaterEqual(r["score"], CFG["thresholds"]["high"])  # F1 i F3 wystarczą

    def test_f_300kn_jump_flags_integrity(self):
        recs = legs_track([((55.1, 21.0), (55.1, 21.5), 12.0)], 60)
        jump_m = 300 * M_PER_NMI / 3600 * 60  # 300 kn przez 60 s
        dlat = jump_m / 111_195
        for r in recs[len(recs) // 2:]:
            r["lat"] += dlat
        res = run(recs)
        self.assertTrue(res["integrity"]["position_integrity_anomaly"])
        self.assertEqual(res["integrity"]["implied_speed_violations"], 1)
        self.assertGreater(res["integrity"]["max_implied_kn"], 250)
        self.assertNotIn("spoof", json.dumps(res).lower())

    def test_duplicate_mmsi_pattern(self):
        recs = legs_track([((55.1, 21.0), (55.1, 21.3), 12.0)], 30)
        for i in range(10, len(recs), 2):  # co drugi raport z innego statku 20 km dalej
            recs[i]["lat"] += 0.18
        tr = build_trajectory("dup", recs, CFG, snapshot_t=recs[-1]["t"])
        out = position_integrity(tr, CFG)
        self.assertGreater(out["duplicate_mmsi_suspect"], 0)

    def test_dense_heading_divergence_and_rough_sea(self):
        recs = legs_track(DRAG_LEGS, 10, heading_offset=30.0)
        r = run(recs)
        self.assertAlmostEqual(r["features"]["heading_divergence"]["value"], 30.0, delta=0.5)
        self.assertEqual(r["features"]["heading_divergence"]["desirability"], 1.0)
        self.assertIsNotNone(r["features"]["speed_jitter"]["value"])
        rough = run(recs, sea=SeaStub(CFG["heading_divergence"]["calm_sea_max_hs_m"] + 1))
        self.assertEqual(rough["features"]["heading_divergence"]["null_reason"], "rough_sea")

    def test_no_heading_in_dense_data(self):
        r = run(legs_track(DRAG_LEGS, 10, heading=False))
        self.assertEqual(r["features"]["heading_divergence"]["null_reason"], "no_heading")

    def test_unknown_length_uses_middle_class(self):
        r = run(legs_track(DRAG_LEGS, 60), length_m=None)
        self.assertEqual(r["length_class"], CFG["anchor_reach"]["unknown_length_class"])

    def test_fleet_baseline_fallback(self):
        # epizod od pierwszego punktu i bez danych po nim -> baza z innych statków tej klasy w komórce
        own = legs_track([((55.0, 20.003), (55.05, 20.003), 4.4)], 60)
        ctx = make_context(with_trap=False)
        fleet = FleetBaseline(CFG)
        for k in range(3):
            other = legs_track([((55.0, 20.1 + k * 0.03), (55.05, 20.15 + k * 0.03), 11.0)], 30)  # ta sama komórka 0.5°, poza buforem
            tr = build_trajectory(f"o{k}", other, CFG, snapshot_t=other[-1]["t"], ship_class="cargo")
            fleet.add(tr, ctx.points(tr.lat, tr.lon, CFG["episode"]["buffer_m"]))
        r = run(own, ctx=ctx, fleet=fleet)
        self.assertEqual(r["baseline"]["source"], "fleet_cell")
        self.assertAlmostEqual(r["features"]["speed_drop"]["value"], 0.6, delta=0.02)


class TestConfigV11(unittest.TestCase):
    """v1.1: okienkowy speed_drop, limit wyniku bez cech zachowania, klasa B. v1.0 bez zmian."""

    def test_v11_rationale_and_frozen(self):
        self.assertEqual(missing_rationale(CFG11), [])
        self.assertTrue(CFG11["frozen"])
        self.assertEqual(CFG11["supersedes"], CFG["version"])

    def test_ais_classes(self):
        self.assertEqual(ais_classes(CFG), ["A"])
        self.assertEqual(ais_classes(CFG11), ["A", "B"])

    def test_v10_unchanged_on_drag(self):
        r = run(legs_track(DRAG_LEGS, 60))
        self.assertAlmostEqual(r["features"]["speed_drop"]["value"], 0.6, delta=0.02)

    def test_late_slowdown_window_vs_episode_median(self):
        # 8.9 km w buforze przy 11 kn, potem 2.2 km (14 min) przy 5 kn: mediana epizodu jest jeszcze szybka
        legs = [((54.80, 19.80), (55.00, 20.003), 11.0), ((55.00, 20.003), (55.08, 20.003), 11.0),
                ((55.08, 20.003), (55.10, 20.003), 5.0), ((55.10, 20.003), (55.10, 20.40), 11.0)]
        r10 = run(legs_track(legs, 60))
        r11 = run(legs_track(legs, 60), cfg=CFG11)
        self.assertLess(r10["features"]["speed_drop"]["desirability"], 0.5)
        self.assertGreaterEqual(r11["features"]["speed_drop"]["value"], 0.5)
        self.assertEqual(r11["features"]["speed_drop"]["desirability"], 1.0)
        self.assertGreater(r11["score"], r10["score"])

    def test_window_stationary_is_not_drag(self):
        approach = legs_track([((55.25, 20.30), (55.25, 20.001), 10.0)], 60)
        stop = stationary((55.25, 20.001), 3, 60, approach[-1]["t"] + 60)
        r = run(approach + stop, cfg=CFG11, ctx=make_context(with_trap=False))
        self.assertLessEqual(r["features"]["speed_drop"]["desirability"], 1.0)
        self.assertGreaterEqual(r["features"]["speed_drop"]["value"], 0.0)

    def test_all_null_cap_below_high(self):
        # brak bazy prędkości i rzadki AIS: żadna cecha; v1.0 daje 0.841, v1.1 < high
        recs = legs_track([((55.00, 20.003), (55.05, 20.003), 6.0)], 120)
        r10, r11 = run(recs), run(recs, cfg=CFG11)
        self.assertEqual(len(r10["behavior_null_features"]), 4)
        self.assertGreaterEqual(r10["score"], CFG["thresholds"]["high"])
        self.assertLess(r11["score"], CFG11["thresholds"]["high"])
        self.assertGreaterEqual(r11["score"], CFG11["thresholds"]["alert"])


class TestPreRegistrationGuard(unittest.TestCase):
    def test_refuses_benchmarks_when_not_frozen(self):
        from scoring.run_scoring import main

        with tempfile.TemporaryDirectory() as d:
            cfg = Path(d) / "scoring_config.json"
            cfg.write_text(json.dumps({**CFG, "frozen": False}))
            p = Path(d) / "benchmarks.json"
            p.write_text(json.dumps({"schema_version": 1, "vessels": {}}))
            self.assertEqual(main(["--config", str(cfg), "--tracks", str(p), "--dry-run"]), 3)


if __name__ == "__main__":
    unittest.main()
