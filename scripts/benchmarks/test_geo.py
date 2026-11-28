"""
Testy interpolacji tras odtworzonych i kontroli przecięcia bufora obiektu.
Biblioteka standardowa (unittest), bez sieci i bez plików danych:
    python3 -m unittest discover -s scripts/benchmarks -p "test_*.py"
"""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_tracks import build_one, validate  # noqa: E402
from geo import (  # noqa: E402
    M_PER_NMI,
    crossing_check,
    gc_interpolate,
    haversine_m,
    interpolate_waypoints,
    parse_utc,
    segment_speeds_kn,
)


def wp(t, lat, lon, unc=1000, sog=None):
    return {"t": t, "lat": lat, "lon": lon, "uncertainty_m": unc, "sog_kn": sog,
            "source": "https://example.org/src", "note": "test"}


class TestGreatCircle(unittest.TestCase):
    def test_haversine_one_degree_latitude(self):
        # 1° szerokości na kuli o promieniu 6371.0088 km ≈ 111.195 km
        self.assertAlmostEqual(haversine_m(59.0, 24.0, 60.0, 24.0), 111_195, delta=5)

    def test_gc_midpoint_on_equator(self):
        lat, lon = gc_interpolate(0.0, 0.0, 0.0, 10.0, 0.5)
        self.assertAlmostEqual(lat, 0.0, places=9)
        self.assertAlmostEqual(lon, 5.0, places=9)

    def test_gc_points_lie_on_great_circle(self):
        # suma odległości A->P->B = A->B dla punktu na ortodromie
        a, b = (59.1, 21.7), (59.7, 24.1)
        for f in (0.1, 0.37, 0.8):
            p = gc_interpolate(*a, *b, f)
            total = haversine_m(*a, *p) + haversine_m(*p, *b)
            self.assertAlmostEqual(total, haversine_m(*a, *b), delta=0.01)
            self.assertAlmostEqual(haversine_m(*a, *p) / haversine_m(*a, *b), f, places=6)


class TestInterpolation(unittest.TestCase):
    def setUp(self):
        self.w = [wp("2024-01-01T00:00:00Z", 59.0, 24.0, 1000),
                  wp("2024-01-01T01:00:00Z", 60.0, 24.0, 3000)]

    def test_step_and_endpoints(self):
        pts = interpolate_waypoints(self.w, 60)
        self.assertEqual(len(pts), 61)  # 0, 60, …, 3600 s
        self.assertEqual(pts[0]["t"], parse_utc(self.w[0]["t"]).timestamp())
        self.assertEqual(pts[-1]["t"], parse_utc(self.w[1]["t"]).timestamp())
        self.assertEqual((pts[0]["lat"], pts[-1]["lat"]), (59.0, 60.0))
        self.assertEqual([p["waypoint"] for p in pts if p["waypoint"] is not None], [0, 1])
        self.assertTrue(all(b["t"] - a["t"] == 60 for a, b in zip(pts, pts[1:])))

    def test_waypoint_off_step_grid_is_kept(self):
        w = [wp("2024-01-01T00:00:00Z", 59.0, 24.0), wp("2024-01-01T00:02:30Z", 59.01, 24.0)]
        pts = interpolate_waypoints(w, 60)
        self.assertEqual([p["t"] - pts[0]["t"] for p in pts], [0, 60, 120, 150])

    def test_segment_sog(self):
        pts = interpolate_waypoints(self.w, 60)
        expected = 111_195 / M_PER_NMI  # kn: ~60.04 nmi w godzinę
        for p in pts:
            self.assertAlmostEqual(p["sog_kn"], expected, delta=0.01)
            self.assertEqual(p["sog_basis"], "segment")
        self.assertAlmostEqual(segment_speeds_kn(self.w)[0], expected, delta=0.01)

    def test_sourced_sog_only_at_waypoint(self):
        self.w[0]["sog_kn"] = 11
        pts = interpolate_waypoints(self.w, 60)
        self.assertEqual(pts[0]["sog_kn"], 11.0)
        self.assertEqual(pts[0]["sog_basis"], "sourced")
        self.assertEqual(pts[1]["sog_basis"], "segment")
        self.assertNotEqual(pts[1]["sog_kn"], 11.0)

    def test_course_north(self):
        pts = interpolate_waypoints(self.w, 600)
        for p in pts:
            diff = (p["cog_deg"] + 180) % 360 - 180  # różnica kątowa względem 0°
            self.assertAlmostEqual(diff, 0.0, delta=0.01)

    def test_uncertainty_linear(self):
        pts = interpolate_waypoints(self.w, 60)
        self.assertEqual(pts[0]["uncertainty_m"], 1000)
        self.assertAlmostEqual(pts[30]["uncertainty_m"], 2000, delta=1e-6)
        self.assertEqual(pts[-1]["uncertainty_m"], 3000)

    def test_rejects_bad_input(self):
        with self.assertRaises(ValueError):
            interpolate_waypoints(self.w[::-1], 60)
        with self.assertRaises(ValueError):
            interpolate_waypoints(self.w[:1], 60)
        with self.assertRaises(ValueError):
            interpolate_waypoints(self.w, 0)
        with self.assertRaises(ValueError):
            parse_utc("2024-01-01T00:00:00")  # bez strefy

    def test_three_segments_monotonic_time(self):
        w = self.w + [wp("2024-01-01T03:00:00Z", 60.0, 26.0)]
        pts = interpolate_waypoints(w, 60)
        self.assertTrue(all(b["t"] > a["t"] for a, b in zip(pts, pts[1:])))
        self.assertEqual(len(pts), 3 * 60 + 1)


class TestCrossing(unittest.TestCase):
    # ślad z zachodu na wschód wzdłuż 59.5°N, od 00:00 do 02:00
    def track(self):
        return interpolate_waypoints([wp("2024-01-01T00:00:00Z", 59.5, 23.0),
                                      wp("2024-01-01T02:00:00Z", 59.5, 25.0)], 60)

    def test_crosses_meridian_cable_at_expected_time(self):
        cable = [[[24.0, 59.0], [24.0, 60.0]]]  # [lon, lat]
        r = crossing_check(self.track(), cable, 2000)
        self.assertEqual(len(r["crossings"]), 1)
        t0 = parse_utc("2024-01-01T00:00:00Z").timestamp()
        # połowa drogi (24° to połowa w długości; ortodroma przy 59.5° odchyla się nieznacznie)
        self.assertAlmostEqual(r["crossings"][0] - t0, 3600, delta=60)
        self.assertEqual(r["min_dist_m"], 0.0)
        self.assertLessEqual(r["first_in_buffer"], r["crossings"][0])

    def test_buffer_without_crossing(self):
        # kabel kończy się 1 km na południe od ortodromy śladu: brak przecięcia, ale jest w buforze 2 km
        # (ortodroma 23°E -> 25°E po 59.5°N wybrzusza się ~420 m na północ od równoleżnika)
        mid_lat, _ = gc_interpolate(59.5, 23.0, 59.5, 25.0, 0.5)
        end_lat = mid_lat - 1000 / 111_195
        cable = [[[24.0, 58.0], [24.0, end_lat]]]
        r = crossing_check(self.track(), cable, 2000)
        self.assertEqual(r["crossings"], [])
        self.assertIsNotNone(r["first_in_buffer"])
        self.assertAlmostEqual(r["min_dist_m"], 1000, delta=30)

    def test_miss(self):
        cable = [[[24.0, 58.0], [24.0, 59.0]]]  # ~55 km na południe
        r = crossing_check(self.track(), cable, 2000)
        self.assertEqual(r["crossings"], [])
        self.assertIsNone(r["first_in_buffer"])
        self.assertGreater(r["min_dist_m"], 50_000)

    def test_multiple_crossings(self):
        cable = [[[23.5, 59.0], [23.5, 60.0]], [[24.5, 59.0], [24.5, 60.0]]]
        r = crossing_check(self.track(), cable, 2000)
        self.assertEqual(len(r["crossings"]), 2)
        self.assertLess(r["crossings"][0], r["crossings"][1])

    def test_empty_inputs(self):
        r = crossing_check([], [[[0, 0], [1, 1]]], 2000)
        self.assertIsNone(r["min_dist_m"])


class TestBuild(unittest.TestCase):
    def doc(self):
        return {
            "id": "t", "reconstructed": True,
            "vessel": {"name": "T", "type": "tanker", "sources": ["https://example.org/v"]},
            "waypoints": [wp("2024-01-01T00:00:00Z", 59.0, 24.0), wp("2024-01-01T00:10:00Z", 59.05, 24.0)],
            "ais_gaps": [{"start_utc": "2024-01-01T00:03:00Z", "end_utc": "2024-01-01T00:05:00Z",
                          "source": "https://example.org/gap"}],
            "damaged": [],
        }

    def test_validate_ok_and_errors(self):
        self.assertEqual(validate(self.doc()), [])
        d = self.doc()
        d["waypoints"][0]["source"] = "TODO"
        d["waypoints"][1]["t"] = "2024-01-01 00:10"
        d["vessel"]["type"] = "bulk"
        self.assertEqual(len(validate(d)), 3)

    def test_rows_heading_null_and_ais_gap(self):
        rows, meta = build_one(self.doc(), 60)
        self.assertEqual(len(rows), 11)
        self.assertTrue(all(len(r) == 6 for r in rows))
        self.assertEqual([r[5] for r in rows], [1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1])
        self.assertIsNone(meta["heading"])
        self.assertEqual(meta["density"], "reconstructed")
        self.assertTrue(meta["reconstructed"])
        self.assertEqual(len(meta["uncertainty_m"]), len(rows))
        self.assertIn("https://example.org/gap", meta["sources"])
        self.assertFalse(any(math.isnan(r[3]) for r in rows))


if __name__ == "__main__":
    unittest.main()
