#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: prawdziwy snapshot AIS z nagrań rejestratora (scripts/ais/record_ais.py).

Czyta godzinne pliki <raw_dir>/<dzień>/ais_<YYYYMMDDTHH>.jsonl.gz strumieniowo (linia po linii,
nigdy wszystkie godziny naraz), zostawia typy wiadomości z config/validation.json (od v1.1 klasa A i B:
PositionReport, StandardClassBPositionReport, ExtendedClassBPositionReport, ShipStaticData, StaticDataReport), łączy dane
statyczne po MMSI i zapisuje:
  public/data/tracks/snapshot.json       ślady w formacie mocka (TracksFile, lib/data/contract.ts)
  data/derived/ais_tracks_full.json      te same ślady + kurs dziobu (heading_deg) dla silnika wyniku;
                                         nie jest commitowany (pochodzi z nagrań AIS)
  public/data/alerts_deck.json           karty statków bez wyniku (wynik dopisuje run_scoring.py)
  public/data/ais_snapshot_summary.json  godziny, luki (rozłączenia), liczby wiadomości, MMSI, bbox

Czas snapshotu = czas ostatniej wiadomości (UTC). Przy mniej niż min_hours nagrania nic nie nadpisuje
(zostaje mock) i zapisuje tylko podsumowanie ze statusem ais_recording_insufficient.

W pliku dla UI pomijamy wiersze z SOG/COG „niedostępne” (ITU-R M.1371), bo UI interpoluje te pola;
w pliku dla silnika zostają (silnik zamienia je na brak).

Tryb --normal-traffic (walidacja, nie UI): całe nagranie z config/validation.json → normal_traffic,
raporty klasy A i B (StandardClassBPositionReport, ExtendedClassBPositionReport, StaticDataReport).
Zapisuje tylko data/derived/normal_traffic_tracks.json i normal_traffic_deck.json (niecommitowane,
pochodzą z nagrań AIS) oraz public/data/normal_traffic_summary.json; snapshotu UI nie rusza.
Karta statku (w obu trybach) ma pole ais_class („A” albo „B”, większość raportów pozycji).

Użycie (z katalogu repo):
    python3 scripts/ais/build_snapshot.py
    python3 scripts/ais/build_snapshot.py --normal-traffic
    python3 scripts/ais/build_snapshot.py --start 2026-11-28T12:00:00Z --end 2026-11-28T15:00:00Z
    python3 scripts/ais/build_snapshot.py --dry-run
Potem: python3 scripts/scoring/run_scoring.py --tracks data/derived/ais_tracks_full.json
"""
from __future__ import annotations

import argparse
import gzip
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "public" / "data"
CFG_VALIDATION = ROOT / "config" / "validation.json"
CFG_SCORING = ROOT / "config" / "scoring_config_v1.1.json"  # aktywny config (scripts/scoring.CONFIG_PATH)
OUT_TRACKS = DATA / "tracks" / "snapshot.json"
OUT_FULL = ROOT / "data" / "derived" / "ais_tracks_full.json"
OUT_DECK = DATA / "alerts_deck.json"
OUT_SUMMARY = DATA / "ais_snapshot_summary.json"
NT_TRACKS = ROOT / "data" / "derived" / "normal_traffic_tracks.json"
NT_DECK = ROOT / "data" / "derived" / "normal_traffic_deck.json"
NT_SUMMARY = DATA / "normal_traffic_summary.json"
# typ wiadomości pozycji -> klasa AIS
POSITION_TYPES = {"PositionReport": "A", "StandardClassBPositionReport": "B", "ExtendedClassBPositionReport": "B"}
SCHEMA_VERSION = 1

# status nawigacyjny AIS (ITU-R M.1371, pole Navigational Status)
NAV_STATUS = {
    0: "Under way using engine", 1: "At anchor", 2: "Not under command", 3: "Restricted manoeuvrability",
    4: "Constrained by draught", 5: "Moored", 6: "Aground", 7: "Engaged in fishing", 8: "Under way sailing",
    11: "Power-driven vessel towing astern", 12: "Power-driven vessel pushing ahead or towing alongside",
    14: "AIS-SART / MOB / EPIRB", 15: "Not defined",
}

# MID (pierwsze 3 cyfry MMSI) -> kod ISO bandery, wg tabeli ITU MARS (Maritime Identification Digits)
MID_FLAG = {
    201: "AL", 202: "AD", 203: "AT", 205: "BE", 206: "BY", 207: "BG", 209: "CY", 210: "CY", 211: "DE",
    212: "CY", 213: "GE", 214: "MD", 215: "MT", 216: "AM", 218: "DE", 219: "DK", 220: "DK", 224: "ES",
    225: "ES", 226: "FR", 227: "FR", 228: "FR", 229: "MT", 230: "FI", 231: "FO", 232: "GB", 233: "GB",
    234: "GB", 235: "GB", 236: "GI", 237: "GR", 238: "HR", 239: "GR", 240: "GR", 241: "GR", 242: "MA",
    243: "HU", 244: "NL", 245: "NL", 246: "NL", 247: "IT", 248: "MT", 249: "MT", 250: "IE", 251: "IS",
    252: "LI", 253: "LU", 254: "MC", 256: "MT", 257: "NO", 258: "NO", 259: "NO", 261: "PL", 262: "ME",
    263: "PT", 264: "RO", 265: "SE", 266: "SE", 267: "SK", 268: "SM", 269: "CH", 270: "CZ", 271: "TR",
    272: "UA", 273: "RU", 275: "LV", 276: "EE", 277: "LT", 278: "SI", 279: "RS", 304: "AG", 305: "AG",
    308: "BS", 309: "BS", 311: "BS", 312: "BZ", 314: "BB", 316: "CA", 319: "KY", 338: "US",
    351: "PA", 352: "PA", 353: "PA", 354: "PA", 355: "PA", 356: "PA", 357: "PA", 366: "US", 367: "US",
    368: "US", 369: "US", 370: "PA", 371: "PA", 372: "PA", 373: "PA", 374: "PA", 375: "VC", 376: "VC",
    377: "VC", 378: "VG", 412: "CN", 413: "CN", 414: "CN", 416: "TW", 431: "JP", 432: "JP", 440: "KR",
    441: "KR", 477: "HK", 503: "AU", 511: "PW", 518: "CK", 538: "MH", 548: "PH", 563: "SG", 564: "SG",
    565: "SG", 566: "SG", 572: "TV", 577: "VU", 613: "CM", 616: "KM", 626: "GA", 636: "LR", 637: "LR",
    667: "SL", 671: "TG", 677: "TZ",
}

FILE_RE = re.compile(r"ais_(\d{8}T\d{2})(?:\.\d+)?\.jsonl\.gz$")
TIME_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(\.\d+)?")


def parse_iso(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def msg_time(meta: dict, rx: float) -> float:
    """Czas z MetaData.time_utc (np. „2026-11-28 12:59:57.109178227 +0000 UTC”); w razie problemu czas odbioru."""
    m = TIME_RE.match(str(meta.get("time_utc", "")))
    if not m:
        return rx
    frac = float("0" + m.group(3)) if m.group(3) else 0.0
    return datetime.fromisoformat(f"{m.group(1)}T{m.group(2)}+00:00").timestamp() + frac


def hour_files(raw: Path, start: float | None, end: float | None) -> list[tuple[float, Path]]:
    out = []
    for p in sorted(raw.glob("*/ais_*.jsonl.gz")):
        m = FILE_RE.search(p.name)
        if not m:
            continue
        h = datetime.strptime(m.group(1), "%Y%m%dT%H").replace(tzinfo=timezone.utc).timestamp()
        if (start is not None and h + 3600 <= start) or (end is not None and h >= end):
            continue
        out.append((h, p))
    return sorted(out)


def valid_mmsi(mmsi: int) -> bool:
    """Stacja statku: 9 cyfr, MID 201-775 (ITU-R M.585)."""
    return 201_000_000 <= mmsi <= 775_999_999


def eta_utc(eta: dict | None, snap_t: float) -> str | None:
    """ETA z AIS nie ma roku: bierzemy rok snapshotu, a gdy wychodzi > 30 dni wstecz, rok następny."""
    if not eta:
        return None
    mo, d, h, mi = eta.get("Month", 0), eta.get("Day", 0), eta.get("Hour", 24), eta.get("Minute", 60)
    if not (1 <= mo <= 12 and 1 <= d <= 31 and 0 <= h <= 23 and 0 <= mi <= 59):
        return None
    snap = datetime.fromtimestamp(snap_t, tz=timezone.utc)
    try:
        t = datetime(snap.year, mo, d, h, mi, tzinfo=timezone.utc)
        if t < snap - timedelta(days=30):
            t = t.replace(year=snap.year + 1)
    except ValueError:
        return None
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def ship_class(code: int | None, classes: dict[str, list[list[int]]]) -> str:
    if code is None:
        return "other"
    for cls, ranges in classes.items():
        if any(lo <= code <= hi for lo, hi in ranges):
            return cls
    return "other"


def static_update(static: dict[int, dict], mmsi: int, mt: str, body: dict) -> None:
    """Dane statyczne w jednym formacie (pola jak w ShipStaticData) z wiadomości klasy A i B."""
    cur = static.setdefault(mmsi, {})
    if mt == "ShipStaticData":
        if body.get("Valid", True):
            cur.update(body)
        return
    if mt == "StaticDataReport":
        ra, rb = body.get("ReportA") or {}, body.get("ReportB") or {}
        if ra.get("Valid") and clean_text(ra.get("Name")):
            cur.setdefault("Name", ra["Name"])
        if rb.get("Valid"):
            if rb.get("ShipType"):
                cur.setdefault("Type", rb["ShipType"])
            if rb.get("Dimension"):
                cur.setdefault("Dimension", rb["Dimension"])
            if clean_text(rb.get("CallSign")):
                cur.setdefault("CallSign", rb["CallSign"])
        return
    if mt == "ExtendedClassBPositionReport":
        if clean_text(body.get("Name")):
            cur.setdefault("Name", body["Name"])
        if body.get("Type"):
            cur.setdefault("Type", body["Type"])
        if body.get("Dimension"):
            cur.setdefault("Dimension", body["Dimension"])


def clean_text(s: object) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip().strip("@").strip()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", type=Path, default=None)
    ap.add_argument("--start", default=None, help="ISO UTC, początek zakresu nagrania")
    ap.add_argument("--end", default=None, help="ISO UTC, koniec zakresu nagrania")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--normal-traffic", action="store_true", help="długie nagranie do walidacji (klasa A i B), bez zmian w snapshocie UI")
    a = ap.parse_args(argv)

    vc = json.loads(CFG_VALIDATION.read_text(encoding="utf-8"))["normal_traffic" if a.normal_traffic else "ais_snapshot"]
    scfg = json.loads(CFG_SCORING.read_text(encoding="utf-8"))
    raw = ROOT / (a.raw or Path(vc["raw_dir"]))
    start = parse_iso(a.start) if a.start else (parse_iso(vc["start_utc"]) if vc["start_utc"] else None)
    end = parse_iso(a.end) if a.end else (parse_iso(vc["end_utc"]) if vc["end_utc"] else None)
    x0, y0, x1, y1 = vc["bbox_lon_lat"]
    gap_s = vc["gap_s"]
    nd = vc["coord_decimals"]
    keep = set(vc["message_types"])

    files = hour_files(raw, start, end)
    if not files:
        print(f"[ais] brak plików ais_*.jsonl.gz w {raw}", file=sys.stderr)
        return 1

    by_type: Counter[str] = Counter()
    n_lines = n_bad = 0
    first_rx = last_rx = prev_rx = None
    gaps: list[dict] = []
    pos: dict[int, list[tuple]] = defaultdict(list)
    cls_count: dict[int, Counter] = defaultdict(Counter)
    static: dict[int, dict] = {}
    meta_name: dict[int, str] = {}
    dropped = Counter()
    pbox = [180.0, 90.0, -180.0, -90.0]
    for _, path in files:
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            for line in fh:
                n_lines += 1
                try:
                    rec = json.loads(line)
                    rx = parse_iso(rec["rx"])
                    msg = rec["msg"]
                except (ValueError, KeyError, TypeError):
                    n_bad += 1
                    continue
                if (start is not None and rx < start) or (end is not None and rx >= end):
                    continue
                mt = msg.get("MessageType", "?")
                by_type[mt] += 1
                reconnect = mt == "SubscriptionConfirmation" and prev_rx is not None
                if prev_rx is not None and (rx - prev_rx > gap_s or reconnect):
                    gaps.append({"start_utc": iso(prev_rx), "end_utc": iso(rx), "duration_s": round(rx - prev_rx, 1),
                                 "kind": "reconnect" if reconnect else "silence"})
                prev_rx = rx if prev_rx is None else max(prev_rx, rx)
                first_rx = rx if first_rx is None else min(first_rx, rx)
                last_rx = rx if last_rx is None else max(last_rx, rx)
                if mt not in keep:
                    continue
                body = msg.get("Message", {}).get(mt, {})
                meta = msg.get("MetaData", {})
                mmsi = body.get("UserID") or meta.get("MMSI")
                if not isinstance(mmsi, int) or not valid_mmsi(mmsi):
                    dropped["invalid_mmsi"] += 1
                    continue
                if mt in ("ShipStaticData", "StaticDataReport", "ExtendedClassBPositionReport"):
                    static_update(static, mmsi, mt, body)
                if mt not in POSITION_TYPES:
                    continue
                lat, lon = body.get("Latitude"), body.get("Longitude")
                if not body.get("Valid", True) or lat is None or lon is None or not (x0 <= lon <= x1 and y0 <= lat <= y1):
                    dropped["outside_bbox_or_invalid"] += 1
                    continue
                t = msg_time(meta, rx)
                pos[mmsi].append((t, lat, lon, body.get("Sog"), body.get("Cog"), body.get("TrueHeading"), body.get("NavigationalStatus")))
                cls_count[mmsi][POSITION_TYPES[mt]] += 1
                if meta.get("ShipName"):
                    meta_name[mmsi] = clean_text(meta["ShipName"])
                pbox = [min(pbox[0], lon), min(pbox[1], lat), max(pbox[2], lon), max(pbox[3], lat)]

    hours = (last_rx - first_rx) / 3600 if first_rx is not None else 0.0
    summary = {
        "schema_version": SCHEMA_VERSION,
        "generated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": "aisstream.io via scripts/ais/record_ais.py",
        "files": [p.relative_to(raw).as_posix() for _, p in files],
        "recorded_start_utc": iso(first_rx) if first_rx else None,
        "recorded_end_utc": iso(last_rx) if last_rx else None,
        "hours_covered": round(hours, 3),
        "gap_threshold_s": gap_s,
        "gaps": gaps,
        "gap_total_s": round(sum(g["duration_s"] for g in gaps), 1),
        "messages_total": sum(by_type.values()),
        "messages_by_type": dict(by_type.most_common()),
        "lines_unparsable": n_bad,
        "message_types_kept": sorted(keep),
        "unique_mmsi_position": len(pos),
        "unique_mmsi_static": len(static),
        "dropped": dict(dropped),
        "coverage_bbox_lon_lat": [round(v, 4) for v in pbox] if pos else None,
    }

    if hours < vc["min_hours"]:
        summary["status"] = "ais_recording_insufficient"
        summary["note"] = f"Only {hours:.2f} h recorded (minimum {vc['min_hours']} h): the synthetic snapshot is kept."
        print(f"[ais] za mało nagrania: {hours:.2f} h < {vc['min_hours']} h; zostaje mock", file=sys.stderr)
        if not a.dry_run:
            OUT_SUMMARY.write_text(json.dumps(summary, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return 0

    snap_t = last_rx
    snap_iso = iso(snap_t)
    classes = scfg["ais_ship_type_classes"]
    full_rows: dict[str, list[list]] = {}
    ui_rows: dict[str, list[list]] = {}
    vessels = []
    sog_na, cog_na = scfg["trajectory"]["sog_not_available_kn"], scfg["trajectory"]["cog_not_available_deg"]
    n_points = 0
    for mmsi in sorted(pos):
        pts = sorted(p for p in pos[mmsi] if p[0] <= snap_t + scfg["trajectory"]["max_future_s"])
        rows_full, rows_ui, seen = [], [], set()
        for t, lat, lon, sog, cog, hdg, _ in pts:
            ti = int(round(t))
            if ti in seen:
                continue
            seen.add(ti)
            la, lo = round(lat, nd), round(lon, nd)
            rows_full.append([ti, la, lo, sog, cog, 1, hdg])
            if sog is not None and cog is not None and sog < sog_na and cog < cog_na:
                rows_ui.append([ti, la, lo, round(sog, 1), round(cog, 1), 1])
        if len(rows_ui) < vc["min_reports"]:
            dropped["too_few_reports"] += 1
            continue
        vid = str(mmsi)
        full_rows[vid] = rows_full
        ui_rows[vid] = rows_ui
        n_points += len(rows_ui)
        st = static.get(mmsi, {})
        dim = st.get("Dimension") or {}
        code = st.get("Type") if st else None
        last = pts[-1]
        length = (dim.get("A", 0) or 0) + (dim.get("B", 0) or 0)
        beam = (dim.get("C", 0) or 0) + (dim.get("D", 0) or 0)
        vessels.append({
            "id": vid,
            "name": clean_text(st.get("Name")) or meta_name.get(mmsi) or f"MMSI {mmsi}",
            "mmsi": vid,
            "imo": str(st["ImoNumber"]) if st.get("ImoNumber") else None,
            "callsign": clean_text(st.get("CallSign")),
            "flag": MID_FLAG.get(mmsi // 1_000_000, ""),
            "ship_type": ship_class(code, classes),
            "ais_type_code": code,
            "length_m": length,
            "beam_m": beam,
            "draught_m": st.get("MaximumStaticDraught") or 0,
            "destination": clean_text(st.get("Destination")) or None,
            "eta_utc": eta_utc(st.get("Eta"), snap_t),
            "built": None,
            "nav_status": NAV_STATUS.get(last[6], "Not defined"),
            "position": {
                "lat": rows_ui[-1][1], "lon": rows_ui[-1][2], "sog_kn": rows_ui[-1][3], "cog_deg": rows_ui[-1][4],
                "ais": "on", "last_ais_utc": iso(rows_ui[-1][0]),
            },
            "risk": {
                "score": 0, "dims": {"proximity": 0, "anchor_reach": 0, "behavior": 0, "trap_distance": 0},
                "category": "normal", "reasons": [],
                "features": {k: "missing" for k in ("speed_drop", "heading_divergence", "slow_distance", "speed_jitter")},
            },
            "evidence": "AIS_ONLY",
            "blind_spots": [],
            "incidents": [],
        })
        vessels[-1]["ais_class"] = cls_count[mmsi].most_common(1)[0][0]
    summary["dropped"] = dict(dropped)
    summary["vessels_kept"] = len(vessels)
    summary["track_points_ui"] = n_points
    summary["status"] = "ok"
    summary["snapshot_utc"] = snap_iso

    tracks_ui = {"schema_version": SCHEMA_VERSION, "snapshot_utc": snap_iso,
                 "columns": ["t_unix_s", "lat", "lon", "sog_kn", "cog_deg", "ais_on", "ais_lat?", "ais_lon?"], "vessels": ui_rows}
    tracks_full = {"schema_version": SCHEMA_VERSION, "snapshot_utc": snap_iso, "density": "recorded",
                   "columns": ["t_unix_s", "lat", "lon", "sog_kn", "cog_deg", "ais_on", "heading_deg"], "vessels": full_rows}
    deck = {
        "schema_version": SCHEMA_VERSION, "snapshot_utc": snap_iso, "window_start_utc": iso(first_rx), "synthetic": False,
        "generator": "scripts/ais/build_snapshot.py", "scoring_config_version": scfg["version"],
        "vessels": vessels, "sar_passes": [],
    }
    print(f"[ais] {len(files)} plików · {hours:.2f} h · {summary['messages_total']} wiadomości · "
          f"{len(gaps)} luk > {gap_s} s · {len(pos)} MMSI z pozycją, {len(vessels)} statków w snapshocie · {n_points} punktów")
    if a.dry_run:
        print(json.dumps(summary, indent=1)[:3000])
        return 0
    summary["vessels_by_ais_class"] = dict(Counter(v["ais_class"] for v in vessels))
    if a.normal_traffic:
        summary["purpose"] = "Normal-traffic recording for validation only (not the UI snapshot)."
        NT_TRACKS.parent.mkdir(parents=True, exist_ok=True)
        NT_TRACKS.write_text(json.dumps(tracks_full, separators=(",", ":")) + "\n", encoding="utf-8")
        NT_DECK.write_text(json.dumps(deck, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        NT_SUMMARY.write_text(json.dumps(summary, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        for q in (NT_TRACKS, NT_DECK, NT_SUMMARY):
            print(f"[ais] zapisano {q.relative_to(ROOT)} ({q.stat().st_size / 1e6:.2f} MB)")
        return 0
    OUT_FULL.parent.mkdir(parents=True, exist_ok=True)
    OUT_FULL.write_text(json.dumps(tracks_full, separators=(",", ":")) + "\n", encoding="utf-8")
    OUT_TRACKS.write_text(json.dumps(tracks_ui, separators=(",", ":")) + "\n", encoding="utf-8")
    OUT_DECK.write_text(json.dumps(deck, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    OUT_SUMMARY.write_text(json.dumps(summary, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for p in (OUT_TRACKS, OUT_DECK, OUT_SUMMARY, OUT_FULL):
        print(f"[ais] zapisano {p.relative_to(ROOT)} ({p.stat().st_size / 1e6:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
