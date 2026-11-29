#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: stan morza (fale) z Copernicus Marine dla okien z config/windows.json.

Zbiory (Baltic Sea wave model, siatka ok. 1 nm, krok 1 h):
    cmems_mod_bal_wav_my_PT1H-i     reanaliza (multi-year), od 1980; dla benchmarków
    cmems_mod_bal_wav_anfc_PT1H-i   analiza i prognoza, ostatnie ~2 lata; dla dnia demo
Skrypt sam wybiera zbiór, który pokrywa całe okno (najpierw reanaliza).

Zmienne: VHM0 (znacząca wysokość fali, m), VMDR (średni kierunek fali, stopnie, skąd).
Uwaga: to model dla obszaru, a nie pomiar przy statku (zarys 4.6).

Konto (darmowe): https://data.marine.copernicus.eu/register
Logowanie raz:   copernicusmarine login
albo zmienne:    COPERNICUSMARINE_SERVICE_USERNAME / COPERNICUSMARINE_SERVICE_PASSWORD

Wyjście
-------
    data/cache/cmems/<okno>.nc         wycinek (AOI x okno czasowe)
    public/data/sea_state.json         per okno: szereg godzinowy (średnia, p90, max VHM0 w AOI)
                                       + siatka VHM0 co ~0.1° w chwili zdarzenia (lub środka okna)

Użycie
------
    pip install copernicusmarine
    python scripts/fetch_sea_state.py
    python scripts/fetch_sea_state.py --window eagle_s
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config" / "windows.json"
CACHE = ROOT / "data" / "cache" / "cmems"
PUBLIC = ROOT / "public" / "data"

DATASETS = ["cmems_mod_bal_wav_my_PT1H-i", "cmems_mod_bal_wav_anfc_PT1H-i"]
VARIABLES = ["VHM0", "VMDR"]
GRID_STEP_DEG = 0.1

# Progi do blind spots (założenia, do kalibracji; zarys 4.5 i 4.10)
HS_SAR_SMALL_BOAT_M = 2.0   # powyżej tego echo małych łodzi ginie w szumie fali (założenie)


def log(msg: str) -> None:
    print(f"[sea] {msg}", flush=True)


def parse(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def dataset_ranges() -> dict[str, tuple[dt.datetime, dt.datetime]]:
    import copernicusmarine as cm

    out = {}
    for ds in DATASETS:
        cat = cm.describe(dataset_id=ds, disable_progress_bar=True)
        for p in cat.products:
            for d in p.datasets:
                if d.dataset_id != ds:
                    continue
                for s in d.versions[-1].parts[0].services:
                    if "time-series" not in str(s.service_name):
                        continue
                    t = next(c for v in s.variables[:1] for c in v.coordinates if c.coordinate_id == "time")
                    ms = lambda x: dt.datetime.fromtimestamp(x / 1000, dt.timezone.utc)  # noqa: E731
                    out[ds] = (ms(t.minimum_value), ms(t.maximum_value))
    return out


def pick_dataset(win: dict, ranges: dict) -> str | None:
    t0, t1 = parse(win["start_utc"]), parse(win["end_utc"])
    for ds in DATASETS:
        if ds in ranges and ranges[ds][0] <= t0 and t1 <= ranges[ds][1]:
            return ds
    return None


def fetch(win: dict, ds: str, force: bool) -> Path:
    import copernicusmarine as cm

    CACHE.mkdir(parents=True, exist_ok=True)
    out = CACHE / f"{win['id']}.nc"
    if out.exists() and not force:
        return out
    lon0, lat0, lon1, lat1 = win["aoi"]
    import os

    creds = Path.home() / ".copernicusmarine" / ".copernicusmarine-credentials"
    if not (creds.exists() or os.environ.get("COPERNICUSMARINE_SERVICE_USERNAME")):
        sys.exit("Brak logowania Copernicus Marine. Konto: https://data.marine.copernicus.eu/register, "
                 "potem: copernicusmarine login")
    log(f"  pobieram {ds}")
    cm.subset(
        dataset_id=ds, variables=VARIABLES,
        minimum_longitude=lon0, maximum_longitude=lon1, minimum_latitude=lat0, maximum_latitude=lat1,
        start_datetime=win["start_utc"], end_datetime=win["end_utc"],
        output_directory=str(CACHE), output_filename=out.name, overwrite=True,
        disable_progress_bar=True,
    )
    return out


def summarize(win: dict, ds: str, nc: Path) -> dict:
    import xarray as xr

    with xr.open_dataset(nc) as x:
        hs = x["VHM0"]
        flat = hs.stack(cell=[d for d in hs.dims if d != "time"])
        series = []
        for i, t in enumerate(x["time"].values):
            v = flat.isel(time=i).values
            v = v[np.isfinite(v)]
            if v.size == 0:
                continue
            series.append({
                "t": np.datetime_as_string(t, unit="m") + "Z",
                "hs_mean": round(float(v.mean()), 2),
                "hs_p90": round(float(np.percentile(v, 90)), 2),
                "hs_max": round(float(v.max()), 2),
            })
        # siatka w chwili zdarzenia albo w środku okna
        ref = parse(win.get("event_utc") or win["start_utc"])
        if not win.get("event_utc"):
            ref += (parse(win["end_utc"]) - ref) / 2
        snap = hs.sel(time=np.datetime64(ref.replace(tzinfo=None)), method="nearest")
        lat_name = "latitude" if "latitude" in snap.dims else "lat"
        lon_name = "longitude" if "longitude" in snap.dims else "lon"
        step_lat = float(abs(snap[lat_name][1] - snap[lat_name][0]))
        k = max(1, round(GRID_STEP_DEG / step_lat))
        coarse = snap.coarsen({lat_name: k, lon_name: k}, boundary="trim").mean()
        vals = coarse.values
        grid = {
            "time_utc": np.datetime_as_string(snap["time"].values, unit="m") + "Z",
            "lat": [round(float(v), 4) for v in coarse[lat_name].values],
            "lon": [round(float(v), 4) for v in coarse[lon_name].values],
            "hs": [[None if not np.isfinite(c) else round(float(c), 2) for c in row] for row in vals],
        }
    hs_all = [s["hs_p90"] for s in series]
    return {
        **{k: win.get(k) for k in ("id", "kind", "label", "event_utc", "start_utc", "end_utc", "aoi")},
        "dataset": ds,
        "variable": "VHM0 (significant wave height, m)",
        "n_hours": len(series),
        "hours_hs_p90_above_sar_threshold": sum(1 for v in hs_all if v > HS_SAR_SMALL_BOAT_M),
        "series": series,
        "grid": grid,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--window", action="append")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args(argv)
    try:
        import copernicusmarine  # noqa: F401
    except ImportError:
        sys.exit("Brak pakietu: pip install copernicusmarine")

    wins = json.loads(CONFIG.read_text())["windows"]
    if a.window:
        wins = [w for w in wins if w["id"] in a.window]
    ranges = dataset_ranges()
    for ds, (t0, t1) in ranges.items():
        log(f"{ds}: {t0:%Y-%m-%d} .. {t1:%Y-%m-%d}")

    path = PUBLIC / "sea_state.json"
    old = {w["id"]: w for w in json.loads(path.read_text()).get("windows", [])} if path.exists() else {}
    for w in wins:
        ds = pick_dataset(w, ranges)
        log(f"{w['id']}: {w['start_utc']} .. {w['end_utc']} -> {ds}")
        if ds is None:
            log("  ! żaden zbiór nie pokrywa okna")
            continue
        s = summarize(w, ds, fetch(w, ds, a.force))
        peak = max((x["hs_max"] for x in s["series"]), default=None)
        log(f"  {s['n_hours']} h, max Hs {peak} m, godzin z p90 > {HS_SAR_SMALL_BOAT_M} m: "
            f"{s['hours_hs_p90_above_sar_threshold']}")
        old[w["id"]] = s

    PUBLIC.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": "Copernicus Marine Service, Baltic Sea wave model",
        "license": "Copernicus Marine Service: free, cite 'E.U. Copernicus Marine Service Information'",
        "note": "Model data for the area, not a measurement at the vessel.",
        "assumptions": {"hs_sar_small_boat_m": HS_SAR_SMALL_BOAT_M, "grid_step_deg": GRID_STEP_DEG},
        "windows": list(old.values()),
    }, ensure_ascii=False, separators=(",", ":")))
    log(f"Zapisano {path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
