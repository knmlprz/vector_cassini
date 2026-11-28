"""
Geometria dla tras odtworzonych (benchmarki). Tylko biblioteka standardowa, żeby testy
(scripts/benchmarks/test_geo.py) działały bez geopandas.

Model Ziemi: kula o promieniu średnim 6 371 008.8 m. Przy odległościach rzędu
setek kilometrów błąd względem elipsoidy to ułamek procenta, czyli dużo mniej niż
niepewność samych punktów trasy (kilometry).
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Iterable, Sequence

R_EARTH_M = 6_371_008.8
M_PER_NMI = 1852.0


# ── czas ────────────────────────────────────────────────────────
def parse_utc(s: str) -> datetime:
    """ISO 8601 z „Z” albo „+00:00” -> datetime w UTC. Odrzuca czasy bez strefy."""
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if d.tzinfo is None:
        raise ValueError(f"czas bez strefy: {s!r}")
    return d.astimezone(timezone.utc)


def fmt_utc(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ── sfera ───────────────────────────────────────────────────────
def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R_EARTH_M * math.asin(min(1.0, math.sqrt(a)))


def initial_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def gc_interpolate(lat1: float, lon1: float, lat2: float, lon2: float, f: float) -> tuple[float, float]:
    """Punkt w ułamku f (0..1) drogi po ortodromie (sferyczna interpolacja wektorów)."""
    p1, l1, p2, l2 = map(math.radians, (lat1, lon1, lat2, lon2))
    d = haversine_m(lat1, lon1, lat2, lon2) / R_EARTH_M
    if d < 1e-12:
        return lat1, lon1
    a = math.sin((1 - f) * d) / math.sin(d)
    b = math.sin(f * d) / math.sin(d)
    x = a * math.cos(p1) * math.cos(l1) + b * math.cos(p2) * math.cos(l2)
    y = a * math.cos(p1) * math.sin(l1) + b * math.cos(p2) * math.sin(l2)
    z = a * math.sin(p1) + b * math.sin(p2)
    return math.degrees(math.atan2(z, math.hypot(x, y))), math.degrees(math.atan2(y, x))


# ── interpolacja trasy ──────────────────────────────────────────
def interpolate_waypoints(waypoints: Sequence[dict], step_s: int) -> list[dict]:
    """
    Waypointy (t ISO, lat, lon, uncertainty_m, sog_kn|None) -> punkty co step_s sekund
    po ortodromach między kolejnymi waypointami. Waypointy zawsze wchodzą do wyniku
    (także gdy nie leżą na siatce kroku).

    Każdy punkt: t (unix s), lat, lon, sog_kn, cog_deg, uncertainty_m, waypoint (indeks|None),
    sog_basis ("sourced" | "segment").
      - sog_kn: z waypointu, jeśli ma źródło (tylko w tym punkcie), inaczej długość odcinka / czas;
      - cog_deg: kurs ortodromy w danym punkcie (wynika z rekonstrukcji, nie z pomiaru);
      - uncertainty_m: liniowo między promieniami waypointów (dolne oszacowanie: nie uwzględnia
        odchylenia rzeczywistej trasy od ortodromy).
    """
    if step_s <= 0:
        raise ValueError("step_s musi być > 0")
    if len(waypoints) < 2:
        raise ValueError("potrzeba co najmniej dwóch waypointów")
    ts = [parse_utc(w["t"]).timestamp() for w in waypoints]
    if any(b <= a for a, b in zip(ts, ts[1:])):
        raise ValueError("czasy waypointów muszą rosnąć ściśle")

    out: list[dict] = []
    n = len(waypoints)
    for i in range(n - 1):
        w0, w1 = waypoints[i], waypoints[i + 1]
        t0, t1 = ts[i], ts[i + 1]
        dist = haversine_m(w0["lat"], w0["lon"], w1["lat"], w1["lon"])
        seg_sog = dist / (t1 - t0) * 3600 / M_PER_NMI
        # punkty: t0, kolejne wielokrotności kroku liczone od t0, bez t1 (dojdzie jako początek następnego)
        k = 0
        while True:
            t = t0 + k * step_s
            if t >= t1:
                break
            f = (t - t0) / (t1 - t0)
            # waypoint dokładnie z pliku (bez błędu zaokrąglenia interpolacji)
            lat, lon = (w0["lat"], w0["lon"]) if k == 0 else gc_interpolate(w0["lat"], w0["lon"], w1["lat"], w1["lon"], f)
            lat_n, lon_n = gc_interpolate(w0["lat"], w0["lon"], w1["lat"], w1["lon"], min(1.0, f + 1e-4))
            cog = initial_bearing_deg(lat, lon, lat_n, lon_n) if dist > 0 else 0.0
            is_wp = k == 0
            sourced = is_wp and w0.get("sog_kn") is not None
            out.append({
                "t": t,
                "lat": lat,
                "lon": lon,
                "sog_kn": float(w0["sog_kn"]) if sourced else seg_sog,
                "sog_basis": "sourced" if sourced else "segment",
                "cog_deg": cog,
                "uncertainty_m": w0["uncertainty_m"] + (w1["uncertainty_m"] - w0["uncertainty_m"]) * f,
                "waypoint": i if is_wp else None,
            })
            k += 1
    # ostatni waypoint: prędkość i kurs z ostatniego odcinka
    wl, wp = waypoints[-1], waypoints[-2]
    last_seg = haversine_m(wp["lat"], wp["lon"], wl["lat"], wl["lon"]) / (ts[-1] - ts[-2]) * 3600 / M_PER_NMI
    out.append({
        "t": ts[-1],
        "lat": wl["lat"],
        "lon": wl["lon"],
        "sog_kn": float(wl["sog_kn"]) if wl.get("sog_kn") is not None else last_seg,
        "sog_basis": "sourced" if wl.get("sog_kn") is not None else "segment",
        "cog_deg": out[-1]["cog_deg"] if out else 0.0,
        "uncertainty_m": wl["uncertainty_m"],
        "waypoint": n - 1,
    })
    return out


def segment_speeds_kn(waypoints: Sequence[dict]) -> list[float]:
    """Prędkość wynikająca z odległości i czasu dla każdego odcinka między waypointami."""
    ts = [parse_utc(w["t"]).timestamp() for w in waypoints]
    return [
        haversine_m(a["lat"], a["lon"], b["lat"], b["lon"]) / (t1 - t0) * 3600 / M_PER_NMI
        for a, b, t0, t1 in zip(waypoints, waypoints[1:], ts, ts[1:])
    ]


# ── przecięcie z obiektem (lokalny rzut równoodległościowy) ─────
def _proj(lat0: float):
    k = math.cos(math.radians(lat0))
    m = math.pi / 180 * R_EARTH_M
    return lambda lat, lon: (lon * m * k, lat * m)


def _seg_intersection(p, p2, q, q2):
    """Ułamki (s, u) przecięcia odcinków p→p2 i q→q2 albo None."""
    rx, ry = p2[0] - p[0], p2[1] - p[1]
    sx, sy = q2[0] - q[0], q2[1] - q[1]
    den = rx * sy - ry * sx
    if abs(den) < 1e-12:
        return None
    qpx, qpy = q[0] - p[0], q[1] - p[1]
    s = (qpx * sy - qpy * sx) / den
    u = (qpx * ry - qpy * rx) / den
    if 0 <= s <= 1 and 0 <= u <= 1:
        return s, u
    return None


def _point_seg_dist(pt, a, b) -> float:
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    f = 0.0 if L2 == 0 else max(0.0, min(1.0, ((pt[0] - ax) * dx + (pt[1] - ay) * dy) / L2))
    return math.hypot(pt[0] - (ax + f * dx), pt[1] - (ay + f * dy))


def crossing_check(points: Sequence[dict], lines: Iterable[Sequence[Sequence[float]]], buffer_m: float) -> dict:
    """
    Czy ślad (punkty z interpolate_waypoints) przecina linię obiektu albo wchodzi w jej bufor.
    lines: lista linii [[lon, lat], ...] (kolejność GeoJSON).

    Zwraca: crossings (czasy unix przecięć osi), first_in_buffer (pierwszy czas w buforze albo None),
    min_dist_m i t_min_dist (najbliższe podejście, liczone dla punktów śladu).
    Rzut lokalny z szerokością odniesienia = średnia szerokość śladu: przy kilkuset km błąd
    rzędu ułamka procenta, pomijalny wobec bufora i niepewności.
    """
    lines = [list(l) for l in lines if len(l) >= 2]
    if not points or not lines:
        return {"crossings": [], "first_in_buffer": None, "min_dist_m": None, "t_min_dist": None}
    lat0 = sum(p["lat"] for p in points) / len(points)
    P = _proj(lat0)
    segs = [(P(a[1], a[0]), P(b[1], b[0])) for l in lines for a, b in zip(l, l[1:])]
    track = [(P(p["lat"], p["lon"]), p["t"]) for p in points]

    crossings: list[float] = []
    for (a, ta), (b, tb) in zip(track, track[1:]):
        for q, q2 in segs:
            hit = _seg_intersection(a, b, q, q2)
            if hit:
                crossings.append(ta + (tb - ta) * hit[0])
    crossings = sorted(set(round(c, 1) for c in crossings))

    best_d, best_t, first_in = math.inf, None, None
    for xy, t in track:
        d = min(_point_seg_dist(xy, q, q2) for q, q2 in segs)
        if d < best_d:
            best_d, best_t = d, t
        if first_in is None and d <= buffer_m:
            first_in = t
    if crossings and (first_in is None or crossings[0] < first_in):
        first_in = crossings[0]
    return {
        "crossings": crossings,
        "first_in_buffer": first_in,
        "min_dist_m": 0.0 if crossings else best_d,
        "t_min_dist": crossings[0] if crossings else best_t,
    }


def time_at_nearest(points: Sequence[dict], lat: float, lon: float) -> tuple[float, float]:
    """(czas, odległość m) punktu śladu najbliższego danemu miejscu."""
    best = min(points, key=lambda p: haversine_m(p["lat"], p["lon"], lat, lon))
    return best["t"], haversine_m(best["lat"], best["lon"], lat, lon)
