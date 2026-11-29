"""
Testy detekcji i dopasowania SAR (scripts/sar) na danych syntetycznych. Bez sieci i bez plików danych.

    python3 -m unittest discover -s tests/sar -t . -v
"""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from sar.cfar import ca_cfar, components, threshold_factor  # noqa: E402
from sar.common import Poly2Geo, dilate_m, haversine_m, rasterize_lonlat  # noqa: E402
from sar.matching import Det, Ves, match  # noqa: E402
from sar.tracks import interp_track  # noqa: E402

CF = dict(guard_radius_px=12, background_radius_px=40, pfa=1e-7, enl=4.4, min_background_fraction=0.5)
M_PER_DEG = 111_195.0


def sea(shape=(600, 600), mean=0.03, enl=4.4, seed=1) -> np.ndarray:
    """Clutter morza: intensywność wielowejrzeniowa ~ gamma(ENL, mean/ENL)."""
    rng = np.random.default_rng(seed)
    return rng.gamma(enl, mean / enl, size=shape).astype(np.float64)


def inject(img: np.ndarray, targets: list[tuple[int, int]], size=(3, 7), gain=40.0) -> None:
    h, w = size
    for r, c in targets:
        img[r : r + h, c : c + w] = img.mean() * gain


def offset(lat: float, lon: float, north_m: float, east_m: float) -> tuple[float, float]:
    return lat + north_m / M_PER_DEG, lon + east_m / (M_PER_DEG * math.cos(math.radians(lat)))


class TestCfar(unittest.TestCase):
    def test_threshold_factor_grows_with_lower_pfa(self):
        self.assertGreater(threshold_factor(1e-8, 4.4), threshold_factor(1e-4, 4.4))
        # ENL = 1 (rozkład wykładniczy): T/mu = -ln(Pfa)
        self.assertAlmostEqual(threshold_factor(1e-6, 1.0), -math.log(1e-6), places=6)

    def test_detects_injected_targets_on_clutter(self):
        img = sea()
        targets = [(100, 100), (100, 400), (300, 250), (480, 120), (500, 480)]
        inject(img, targets)
        valid = np.ones(img.shape, bool)
        det, _ = ca_cfar(img, valid, **CF)
        blobs = components(det, img, min_area_px=3, max_area_px=4000)
        self.assertEqual(len(blobs), len(targets))
        for r, c in targets:
            self.assertTrue(any(abs(b.row - (r + 1)) < 2 and abs(b.col - (c + 3)) < 2 for b in blobs), (r, c))
        # rozpiętość wzdłuż osi głównej ~ 7 px (cel 3 x 7)
        self.assertTrue(all(6 <= b.length_px <= 8.5 for b in blobs))

    def test_pure_clutter_has_few_false_alarms(self):
        img = sea(seed=7)
        det, _ = ca_cfar(img, np.ones(img.shape, bool), **CF)
        blobs = components(det, img, min_area_px=3, max_area_px=4000)
        self.assertLessEqual(len(blobs), 1)

    def test_bright_neighbour_in_guard_window_does_not_hide_target(self):
        img = sea(seed=3)
        inject(img, [(300, 300), (300, 310)], size=(3, 5))  # dwa statki 5 px od siebie
        det, _ = ca_cfar(img, np.ones(img.shape, bool), **CF)
        self.assertTrue(det[301, 302] and det[301, 312])


class TestMasks(unittest.TestCase):
    def test_masked_land_and_turbine_produce_no_detections(self):
        img = sea(seed=5)
        img[:, :150] *= 30.0  # jasny ląd po lewej (miasto, brzeg)
        inject(img, [(200, 400)], size=(4, 4), gain=200.0)  # turbina
        inject(img, [(450, 450)])  # statek
        land = np.zeros(img.shape, bool); land[:, :150] = True
        land_buf = dilate_m(land, 500, 20.0)  # 25 px w morze
        struct = np.zeros(img.shape, bool); struct[195:210, 395:410] = True
        valid = ~(land_buf | struct)
        det, _ = ca_cfar(img, valid, **CF)
        self.assertFalse(det[:, :175].any(), "detection in the coastal buffer")
        self.assertFalse(det[195:210, 395:410].any(), "turbine detected")
        blobs = components(det, img, 3, 4000)
        self.assertEqual(len(blobs), 1)
        self.assertAlmostEqual(blobs[0].row, 451, delta=1.5)

    def test_coast_buffer_width(self):
        land = np.zeros((50, 200), bool); land[:, :50] = True
        buf = dilate_m(land, 500, 20.0)
        self.assertTrue(buf[25, 74])  # 500 m = 25 px
        self.assertFalse(buf[25, 77])

    def test_rasterize_lonlat_with_mapping(self):
        # siatka 100 x 100 px; lon 18.0..18.1 -> kolumna 0..100, lat 54.1..54.0 -> wiersz 0..100
        def to_px(lons, lats):
            return (54.1 - np.asarray(lats)) * 1000, (np.asarray(lons) - 18.0) * 1000

        poly = {"type": "Polygon", "coordinates": [[[18.02, 54.08], [18.05, 54.08], [18.05, 54.05], [18.02, 54.05], [18.02, 54.08]]]}
        m = rasterize_lonlat([poly], (100, 100), to_px)
        self.assertTrue(m[30:50, 20:50].all())
        self.assertFalse(m[60:, :].any())
        self.assertFalse(m[:, 60:].any())


class TestGeo(unittest.TestCase):
    def test_poly2_round_trip(self):
        rows, cols = np.meshgrid(np.linspace(0, 16000, 10), np.linspace(0, 25000, 21), indexing="ij")
        lon = 17.0 + cols.ravel() * 1.6e-4 + rows.ravel() * 3e-5 + 1e-10 * cols.ravel() ** 2
        lat = 56.0 + rows.ravel() * 9e-5 - cols.ravel() * 1e-5
        g = Poly2Geo.fit(rows.ravel(), cols.ravel(), lon, lat)
        self.assertLess(g.rms_m, 1.0)
        r, c = g.rowcol(lon[50:52], lat[50:52])
        self.assertTrue(np.allclose(r, rows.ravel()[50:52], atol=2) and np.allclose(c, cols.ravel()[50:52], atol=2))


class TestMatching(unittest.TestCase):
    LAT, LON = 55.0, 18.0

    def test_displaced_targets_match_one_to_one_nearest_first(self):
        # SAR przesuwa ruchome cele w azymucie o setki metrów
        a = Ves("A", self.LAT, self.LON, length_m=200)
        b_lat, b_lon = offset(self.LAT, self.LON, 0, 1200)
        b = Ves("B", b_lat, b_lon, length_m=180)
        d1 = Det("d1", *offset(self.LAT, self.LON, 700, 0), length_m=190)   # 700 m od A, ok. 1390 m od B
        d2 = Det("d2", *offset(b_lat, b_lon, -400, 0), length_m=170)        # 400 m od B
        r = match([d1, d2], [a, b], tolerance_m=1500, integrity_max_offset_m=5000)
        self.assertEqual(sorted((x[0], x[1]) for x in r.matched), [("d1", "A"), ("d2", "B")])
        self.assertEqual(r.unmatched_dets, [])
        self.assertEqual(r.unmatched_vessels, [])

    def test_one_echo_cannot_confirm_two_vessels(self):
        a = Ves("A", self.LAT, self.LON)
        b = Ves("B", *offset(self.LAT, self.LON, 300, 0))
        d = Det("d", *offset(self.LAT, self.LON, 250, 0))
        r = match([d], [a, b], 1500, 5000)
        self.assertEqual([(x[0], x[1]) for x in r.matched], [("d", "B")])
        self.assertEqual(r.unmatched_vessels, ["A"])

    def test_offset_beyond_tolerance_is_integrity_candidate(self):
        a = Ves("A", self.LAT, self.LON, length_m=200)
        d = Det("d", *offset(self.LAT, self.LON, 0, 3000), length_m=210)
        r = match([d], [a], 1500, 5000)
        self.assertEqual(r.matched, [])
        self.assertEqual([(x[0], x[1]) for x in r.integrity], [("d", "A")])
        self.assertAlmostEqual(r.integrity[0][2], 3000, delta=20)

    def test_length_mismatch_is_not_integrity_candidate(self):
        a = Ves("A", self.LAT, self.LON, length_m=300)
        d = Det("d", *offset(self.LAT, self.LON, 0, 3000), length_m=40)
        r = match([d], [a], 1500, 5000)
        self.assertEqual(r.integrity, [])
        self.assertEqual(r.unmatched_dets, ["d"])
        self.assertEqual(r.unmatched_vessels, ["A"])

    def test_far_echo_stays_unmatched(self):
        r = match([Det("d", *offset(self.LAT, self.LON, 9000, 0))], [Ves("A", self.LAT, self.LON)], 1500, 5000)
        self.assertEqual(r.unmatched_dets, ["d"])
        self.assertEqual(r.unmatched_vessels, ["A"])

    def test_reconstructed_position_never_confirms(self):
        v = Ves("bench", self.LAT, self.LON, uncertainty_m=25000, length_m=225)
        d_near = Det("d1", *offset(self.LAT, self.LON, 100, 0))
        d_far = Det("d2", *offset(self.LAT, self.LON, 30000, 0))
        r = match([d_near, d_far], [v], 1500, 5000)
        self.assertEqual(r.matched, [])
        self.assertEqual(r.integrity, [])
        self.assertEqual([(x[0], x[1]) for x in r.uncertain], [("d1", "bench")])
        self.assertEqual(r.unmatched_vessels, [])  # niepewnej pozycji nie raportujemy jako „AIS bez echa”


class TestTracks(unittest.TestCase):
    ROWS = [[1000, 55.0, 18.0, 10.0, 90.0, 1], [1300, 55.0, 18.02, 10.0, 90.0, 1], [3000, 55.0, 18.1, 10.0, 90.0, 1]]

    def test_interpolates_inside_short_gap(self):
        lat, lon, on, dt = interp_track(self.ROWS, 1150, max_gap_s=600, max_extra_s=180)
        self.assertAlmostEqual(lon, 18.01, places=6)
        self.assertTrue(on)
        self.assertEqual(dt, 150)

    def test_long_gap_gives_no_position(self):
        self.assertIsNone(interp_track(self.ROWS, 2000, max_gap_s=600, max_extra_s=180))

    def test_extrapolation_limited(self):
        lat, lon, _, _ = interp_track(self.ROWS, 3100, max_gap_s=600, max_extra_s=180)
        moved = haversine_m(55.0, 18.1, lat, lon)
        self.assertAlmostEqual(moved, 10 * 1852 / 3600 * 100, delta=2)
        self.assertIsNone(interp_track(self.ROWS, 3500, max_gap_s=600, max_extra_s=180))

    def test_ais_off_points_are_not_ais_positions(self):
        rows = [[0, 55.0, 18.0, 5, 90, 1], [60, 55.0, 18.001, 5, 90, 0], [120, 55.0, 18.002, 5, 90, 0]]
        self.assertIsNone(interp_track(rows, 100, max_gap_s=600, max_extra_s=10))


class TestStationaryAndAmbiguity(unittest.TestCase):
    """Reguły 0.3.0: statek na kotwicy z rzadkimi raportami, echo w zasięgu statku bez pozycji w chwili zdjęcia."""

    KW = {"max_gap_s": 600, "max_extra_s": 180, "stationary_sog_kn": 1.0, "max_stationary_gap_s": 3600, "stationary_max_drift_m": 500}

    def test_anchored_vessel_keeps_position_across_long_gap(self):
        rows = [[0, 54.5, 18.8, 0.1, 200, 1], [2400, 54.5005, 18.8003, 0.2, 210, 1]]
        p = interp_track(rows, 1200, **self.KW)
        self.assertIsNotNone(p)
        self.assertAlmostEqual(p[0], 54.50025, places=5)
        # bez reguły statku stojącego: brak pozycji (stare zachowanie)
        self.assertIsNone(interp_track(rows, 1200, max_gap_s=600, max_extra_s=180))

    def test_anchored_vessel_one_sided_hold_is_limited(self):
        rows = [[0, 54.5, 18.8, 0.0, 0, 1]]
        self.assertIsNotNone(interp_track(rows, 3000, **self.KW))
        self.assertIsNone(interp_track(rows, 4000, **self.KW))

    def test_moving_vessel_long_gap_uses_only_short_extrapolation(self):
        rows = [[0, 55.0, 18.0, 10.0, 90.0, 1], [3000, 55.0, 18.3, 10.0, 90.0, 1]]
        self.assertIsNotNone(interp_track(rows, 100, **self.KW))  # 100 s od raportu: ekstrapolacja
        self.assertIsNone(interp_track(rows, 1500, **self.KW))  # środek długiej przerwy: brak pozycji

    def test_dragging_anchor_is_not_held(self):
        # SOG < 1 kn w obu raportach, ale przesunięcie 2 km: nie interpolujemy jak statku stojącego
        rows = [[0, 54.5, 18.8, 0.5, 0, 1], [2400, 54.518, 18.8, 0.5, 0, 1]]
        self.assertIsNone(interp_track(rows, 1200, **self.KW))

    def test_ambiguous_reach_grows_with_time_and_speed(self):
        from sar.tracks import ambiguous_reach

        tracks = {"a": [[0, 55.0, 18.0, 10.0, 90.0, 1]], "b": [[0, 55.0, 18.0, 0.0, 0.0, 1]], "c": [[0, 55.0, 18.0, 10.0, 90.0, 1]]}
        r = {vid: rad for vid, _, _, rad in ambiguous_reach(tracks, 600, 1800, 1500, exclude={"c"})}
        self.assertNotIn("c", r)  # statek z pozycją w chwili zdjęcia nie tworzy niejednoznaczności
        self.assertAlmostEqual(r["a"], 1500 + 10 * 1852 / 3600 * 600, delta=1)
        self.assertAlmostEqual(r["b"], 1500 + 0.5 * 1852 / 3600 * 600, delta=1)  # minimalny SOG 0,5 kn
        self.assertEqual(ambiguous_reach(tracks, 5000, 1800, 1500, exclude=set()), [])  # poza oknem


class TestRecording(unittest.TestCase):
    """Pozycje AIS z surowego nagrania (sceny poza snapshotem) na syntetycznych plikach godzinnych."""

    T0 = 1_795_878_000  # 2026-11-28T15:00:00Z, początek godziny

    def write_hour(self, raw: Path, hour: int, recs: list[tuple[float, dict]]) -> None:
        import gzip
        import json
        from datetime import datetime, timezone

        d = datetime.fromtimestamp(hour, timezone.utc)
        p = raw / d.strftime("%Y-%m-%d") / f"ais_{d.strftime('%Y%m%dT%H')}.jsonl.gz"
        p.parent.mkdir(parents=True, exist_ok=True)
        with gzip.open(p, "wt", encoding="utf-8") as fh:
            for rx, msg in recs:
                iso = datetime.fromtimestamp(rx, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
                fh.write(json.dumps({"rx": iso, "msg": msg}) + "\n")

    @staticmethod
    def pos(mmsi: int, lat: float, lon: float, sog: float = 10.0, cog: float = 90.0) -> dict:
        return {"MessageType": "PositionReport", "MetaData": {"MMSI": mmsi},
                "Message": {"PositionReport": {"UserID": mmsi, "Latitude": lat, "Longitude": lon, "Sog": sog,
                                               "Cog": cog, "Valid": True}}}

    def test_rows_coverage_and_reception(self):
        import tempfile

        from sar.tracks import recording_covers, recording_hours, recording_rows, reports_in_bbox

        t = self.T0 + 1800
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp)
            recs = [(self.T0 + s, self.pos(261000001, 54.5, 18.6 + s * 1e-5)) for s in range(0, 3600, 5)]
            recs.append((t, self.pos(261000002, 54.6, 18.7, sog=102.3)))  # SOG „niedostępne”: pomijany
            recs.append((t, self.pos(12345, 54.6, 18.7)))  # niepoprawny MMSI
            self.write_hour(raw, self.T0, recs)
            hours = recording_hours(raw)
            self.assertTrue(recording_covers(t, 900, hours))
            self.assertFalse(recording_covers(self.T0 + 3500, 900, hours))  # okno wchodzi w brakującą godzinę
            rows, _, cov = recording_rows(t, 900, gap_s=30, raw=raw)
            self.assertEqual(list(rows), ["261000001"])
            self.assertTrue(cov["complete"])
            self.assertEqual(reports_in_bbox(rows, [18.5, 54.4, 18.9, 54.7], t, 900), 1)
            # ciągły strumień, ale nikt nie raportuje w wycinku = brak odbioru, nie „ciemne” statki
            self.assertEqual(reports_in_bbox(rows, [19.1, 54.6, 19.8, 55.2], t, 900), 0)

    def test_silence_makes_coverage_incomplete(self):
        import tempfile

        from sar.tracks import recording_rows

        t = self.T0 + 1800
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp)
            recs = [(self.T0 + s, self.pos(261000001, 54.5, 18.6)) for s in range(0, 3600, 5) if not 1700 <= s <= 1800]
            self.write_hour(raw, self.T0, recs)
            _, _, cov = recording_rows(t, 900, gap_s=30, raw=raw)
            self.assertFalse(cov["complete"])
            self.assertGreater(cov["max_gap_s"], 30)


class TestSceneSelection(unittest.TestCase):
    def test_frames_of_one_pass_share_key(self):
        from sar.select_scenes import pass_key

        a = pass_key("S1C_IW_GRDH_1SDV_20261129T045901_20261129T045926_010547_015166")
        b = pass_key("S1C_IW_GRDH_1SDV_20261129T045926_20261129T045951_010547_015166")
        c = pass_key("S1D_IW_GRDH_1SDV_20261128T161920_20261128T161945_005670_00AE2B")
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_ais_coverage_classes(self):
        from sar.select_scenes import ais_coverage

        span = (10_000.0, 20_000.0)
        hours = {3600 * k for k in range(0, 3)}  # nagranie 0:00..3:00
        self.assertEqual(ais_coverage(15_000, span, 180, hours, 900), "snapshot")
        self.assertEqual(ais_coverage(20_100, span, 180, hours, 900), "snapshot")  # ekstrapolacja
        self.assertEqual(ais_coverage(5_000, span, 180, hours, 900), "recording")
        self.assertEqual(ais_coverage(30_000, span, 180, hours, 900), "none")


if __name__ == "__main__":
    unittest.main()
