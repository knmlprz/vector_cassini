#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: wyszukiwanie scen Sentinel-1 IW GRD w oknach z config/windows.json.

Katalog CDSE (OData) jest publiczny: wyszukiwanie NIE wymaga konta.
Konto CDSE (darmowe) jest potrzebne dopiero do pobrania scen (--download).

Wyjście
-------
    data/cache/s1/search_<okno>.json   surowa odpowiedź katalogu
    public/data/sar_passes.json        przeloty per okno: czas, satelita, orbita, footprint, czy pokrywa AOI
    data/raw/s1/<nazwa>.zip            sceny (tylko z --download; ok. 1 GB każda)

Użycie
------
    python scripts/sentinel1_search.py
    CDSE_USER=... CDSE_PASSWORD=... python scripts/sentinel1_search.py --download --window eagle_s
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path

import requests
from shapely import wkt
from shapely.geometry import box, mapping

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config" / "windows.json"
CACHE = ROOT / "data" / "cache" / "s1"
RAW = ROOT / "data" / "raw" / "s1"
PUBLIC = ROOT / "public" / "data"

ODATA = "https://catalogue.dataspace.copernicus.eu/odata/v1/Products"
TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"
DOWNLOAD = "https://download.dataspace.copernicus.eu/odata/v1/Products({id})/$value"
USER_AGENT = "vector-maritime-hackathon/0.1"


def log(msg: str) -> None:
    print(f"[s1] {msg}", flush=True)


def iso_z(s: str) -> str:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def search(win: dict) -> list[dict]:
    lon0, lat0, lon1, lat1 = win["aoi"]
    poly = f"POLYGON(({lon0} {lat0},{lon1} {lat0},{lon1} {lat1},{lon0} {lat1},{lon0} {lat0}))"
    flt = (
        "Collection/Name eq 'SENTINEL-1' "
        "and Attributes/OData.CSC.StringAttribute/any(att:att/Name eq 'productType' "
        "and att/OData.CSC.StringAttribute/Value eq 'IW_GRDH_1S') "
        f"and OData.CSC.Intersects(area=geography'SRID=4326;{poly}') "
        f"and ContentDate/Start gt {iso_z(win['start_utc'])} "
        f"and ContentDate/Start lt {iso_z(win['end_utc'])}"
    )
    params = {"$filter": flt, "$top": 200, "$orderby": "ContentDate/Start asc", "$expand": "Attributes"}
    r = requests.get(ODATA, params=params, headers={"User-Agent": USER_AGENT}, timeout=120)
    r.raise_for_status()
    js = r.json()
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"search_{win['id']}.json").write_text(json.dumps(js))
    return js.get("value", [])


def summarize(win: dict, products: list[dict]) -> dict:
    aoi = box(*win["aoi"])
    passes = []
    for p in products:
        attrs = {a["Name"]: a.get("Value") for a in p.get("Attributes", [])}
        fp = p.get("Footprint") or ""
        geom = wkt.loads(fp.split(";", 1)[1].rstrip("'")) if ";" in fp else None
        cover = round(geom.intersection(aoi).area / aoi.area, 3) if geom is not None else None
        passes.append({
            "id": p["Id"],
            "name": p["Name"],
            "start_utc": p["ContentDate"]["Start"],
            "end_utc": p["ContentDate"]["End"],
            "platform": attrs.get("platformShortName", "") + attrs.get("platformSerialIdentifier", ""),
            "orbit_direction": attrs.get("orbitDirection"),
            "relative_orbit": attrs.get("relativeOrbitNumber"),
            "polarisation": attrs.get("polarisationChannels"),
            "aoi_cover_fraction": cover,
            "online": p.get("Online"),
            "size_mb": round(p.get("ContentLength", 0) / 2**20),
            "footprint": mapping(geom) if geom is not None else None,
        })
    out = {k: win.get(k) for k in ("id", "kind", "label", "event_utc", "start_utc", "end_utc", "aoi")}
    out["n_scenes"] = len(passes)
    if win.get("event_utc") and passes:
        ev = dt.datetime.fromisoformat(win["event_utc"].replace("Z", "+00:00"))
        for ps in passes:
            t = dt.datetime.fromisoformat(ps["start_utc"].replace("Z", "+00:00"))
            ps["hours_from_event"] = round((t - ev).total_seconds() / 3600, 1)
    out["passes"] = passes
    return out


def env_or_dotenv(name: str) -> str | None:
    """Zmienna środowiskowa albo linia NAME=... z .env.local w katalogu repo."""
    if os.environ.get(name):
        return os.environ[name]
    env = ROOT / ".env.local"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.strip().startswith(f"{name}="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return None


def get_token() -> str:
    u, p = env_or_dotenv("CDSE_USER"), env_or_dotenv("CDSE_PASSWORD")
    if not (u and p):
        sys.exit("Do pobierania dopisz do .env.local linie CDSE_USER=... i CDSE_PASSWORD=... "
                 "(konto: https://dataspace.copernicus.eu)")
    r = requests.post(TOKEN_URL, data={"client_id": "cdse-public", "grant_type": "password",
                                       "username": u, "password": p}, timeout=60)
    if not r.ok:
        err = None
        try:
            err = r.json()
            why = f"{err.get('error')}: {err.get('error_description')}"
        except ValueError:
            why = r.text[:200]
        hint = {
            "invalid_grant": "zły e-mail/hasło albo konto bez hasła (logowanie zewnętrzne); "
                             "przy włączonym 2FA potrzebny kod TOTP",
            "invalid_request": "konto niedokończone: potwierdź e-mail i zaakceptuj regulamin po zalogowaniu w przeglądarce",
        }.get(err.get("error") if isinstance(err, dict) else None, "")
        sys.exit(f"Logowanie CDSE odrzucone (HTTP {r.status_code}) {why}" + (f"\n  -> {hint}" if hint else ""))
    return r.json()["access_token"]


def download(passes: list[dict]) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    tok = get_token()
    for ps in passes:
        out = RAW / f"{ps['name'].removesuffix('.SAFE')}.zip"
        if out.exists():
            log(f"  jest: {out.name}")
            continue
        log(f"  pobieram {out.name} ({ps['size_mb']} MB)")
        with requests.get(DOWNLOAD.format(id=ps["id"]), headers={"Authorization": f"Bearer {tok}"},
                          stream=True, timeout=600) as r:
            r.raise_for_status()
            tmp = out.with_suffix(".part")
            with open(tmp, "wb") as f:
                for chunk in r.iter_content(2**20):
                    f.write(chunk)
            tmp.rename(out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--window", action="append", help="id okna z config/windows.json (domyślnie wszystkie)")
    ap.add_argument("--download", action="store_true", help="pobierz sceny (wymaga konta CDSE)")
    ap.add_argument("--min-cover", type=float, default=0.05, help="minimalne pokrycie AOI przy pobieraniu")
    a = ap.parse_args(argv)

    wins = json.loads(CONFIG.read_text())["windows"]
    if a.window:
        wins = [w for w in wins if w["id"] in a.window]
    results = []
    for w in wins:
        log(f"{w['id']}: {w['start_utc']} .. {w['end_utc']}, AOI {w['aoi']}")
        s = summarize(w, search(w))
        results.append(s)
        for ps in s["passes"]:
            h = f", {ps['hours_from_event']:+.1f} h od zdarzenia" if "hours_from_event" in ps else ""
            log(f"  {ps['start_utc'][:16]}  {ps['platform']:4s} {ps['orbit_direction'] or '':10s} "
                f"pokrycie AOI {ps['aoi_cover_fraction']:.0%}{h}")
        if not s["passes"]:
            log("  brak scen IW GRD w tym oknie")
        if a.download:
            download([p for p in s["passes"] if (p["aoi_cover_fraction"] or 0) >= a.min_cover])

    PUBLIC.mkdir(parents=True, exist_ok=True)
    # scal z istniejącym plikiem, żeby --window nie kasował innych okien
    path = PUBLIC / "sar_passes.json"
    old = json.loads(path.read_text()).get("windows", []) if path.exists() else []
    by_id = {w["id"]: w for w in old} | {w["id"]: w for w in results}
    path.write_text(json.dumps({
        "generated_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": "Copernicus Data Space Ecosystem, Sentinel-1 IW GRDH (OData catalogue)",
        "license": "Copernicus Sentinel data, free and open (cite: contains modified Copernicus Sentinel data [year])",
        "windows": list(by_id.values()),
    }, ensure_ascii=False, indent=1))
    log(f"Zapisano {path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
