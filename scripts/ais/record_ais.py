#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: rejestrator AIS z aisstream.io (WebSocket).

aisstream.io nie ma historii ani REST: dane istnieją tylko wtedy, gdy ten proces
działa. Dlatego rejestrator ma działać non stop (Raspberry Pi + systemd).

Format zapisu
-------------
Jedna linia = jedna wiadomość, bez przetwarzania (bezstratnie):
    {"rx":"2026-11-28T13:05:01.123Z","msg":{...surowy JSON z aisstream...}}
"rx" = czas odbioru na naszej maszynie (UTC). Czas nadania jest w msg.MetaData.time_utc.

Pliki (UTC, rotacja co godzinę):
    <out>/2026-11-28/ais_20261128T13.jsonl.part   bieżąca godzina, dopisywana
    <out>/2026-11-28/ais_20261128T13.jsonl.gz     zamknięta godzina, skompresowana
Pliki .part z poprzednich godzin (np. po awarii prądu) są kompresowane przy starcie.
Uszkodzona ostatnia linia w .part (urwany zapis) jest pomijana przy kompresji.

<out>/status.json: stan na bieżąco (ostatnia wiadomość, liczniki, rozłączenia).

Klucz API: zmienna AISSTREAM_API_KEY albo plik .env.local w katalogu repo
(linia AISSTREAM_API_KEY=...). Nigdy w repo.

Użycie
------
    pip install "websockets>=13"
    python3 scripts/ais/record_ais.py                      # nagrywa bez końca
    python3 scripts/ais/record_ais.py --duration 60        # test: 60 s i koniec
    python3 scripts/ais/record_ais.py --out /mnt/usb/ais   # dane na dysk USB
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import gzip
import json
import logging
import os
import random
import shutil
import signal
import sys
import threading
import time
from pathlib import Path

try:
    from websockets.asyncio.client import connect  # websockets >= 13
except ImportError:  # starsze wersje
    from websockets import connect  # type: ignore

from websockets.exceptions import ConnectionClosed, InvalidStatus  # type: ignore

ROOT = Path(__file__).resolve().parents[2]
URL = "wss://stream.aisstream.io/v0/stream"

# lon_min, lat_min, lon_max, lat_max: ten sam prostokąt co w fetch_seabed_data.py
BALTIC_BBOX = (9.0, 53.0, 31.0, 66.0)

MESSAGE_TYPES = [
    "PositionReport",                # klasa A (statki handlowe): pozycja, SOG, COG, heading, status
    "StandardClassBPositionReport",  # klasa B (mniejsze jednostki)
    "ExtendedClassBPositionReport",
    "ShipStaticData",                # klasa A: nazwa, IMO, typ, wymiary, zanurzenie, cel podróży
    "StaticDataReport",              # klasa B: nazwa, typ, wymiary
]

FLUSH_EVERY_S = 5          # jak często zrzucać bufor na dysk (karta SD: nie za często)
STALL_TIMEOUT_S = 120      # brak wiadomości przez tyle sekund = zerwane połączenie
STABLE_AFTER_S = 60        # połączenie żyjące tyle sekund resetuje backoff
BACKOFF_MIN_S, BACKOFF_MAX_S = 2, 300
STATS_EVERY_S = 300
MIN_FREE_MB = 500

log = logging.getLogger("ais")


# ──────────────────────────────────────────────────────────────────────────
def load_api_key() -> str:
    key = os.environ.get("AISSTREAM_API_KEY", "").strip()
    if key:
        return key
    env = ROOT / ".env.local"
    if env.exists():
        for line in env.read_text().splitlines():
            line = line.strip()
            if line.startswith("AISSTREAM_API_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("Brak klucza: ustaw AISSTREAM_API_KEY albo dopisz go do .env.local")


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso_ms(t: dt.datetime) -> str:
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"


# ──────────────────────────────────────────────────────────────────────────
class HourlyWriter:
    """Dopisuje do <dzień>/ais_<YYYYMMDDTHH>.jsonl.part, po pełnej godzinie kompresuje do .gz."""

    def __init__(self, out: Path):
        self.out = out
        self.hour_key: str | None = None
        self.path: Path | None = None
        self.fh = None
        self.last_flush = time.monotonic()

    def _part_path(self, t: dt.datetime) -> Path:
        return self.out / t.strftime("%Y-%m-%d") / f"ais_{t.strftime('%Y%m%dT%H')}.jsonl.part"

    def write(self, t: dt.datetime, line: str) -> None:
        key = t.strftime("%Y%m%dT%H")
        if key != self.hour_key:
            self._rotate(t, key)
        self.fh.write(line)
        if time.monotonic() - self.last_flush >= FLUSH_EVERY_S:
            self.flush()

    def flush(self) -> None:
        if self.fh:
            self.fh.flush()
            os.fsync(self.fh.fileno())
        self.last_flush = time.monotonic()

    def _rotate(self, t: dt.datetime, key: str) -> None:
        old = self.path
        self.close()
        self.hour_key = key
        self.path = self._part_path(t)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.fh = open(self.path, "a", encoding="utf-8")
        if old:  # w osobnym wątku, żeby nie wstrzymywać odbioru (wolny procesor Pi)
            threading.Thread(target=_compress_safe, args=(old,), name="gzip").start()

    def close(self) -> None:
        if self.fh:
            self.flush()
            self.fh.close()
            self.fh = None


def compress_part(part: Path) -> None:
    """part -> .gz; pomija urwane linie; .part kasowany dopiero po udanym zapisie."""
    gz = part.with_suffix(".gz")            # ais_X.jsonl.part -> ais_X.jsonl.gz
    if gz.exists():                         # nie nadpisuj: dołóż sufiks
        i = 1
        while (alt := part.with_name(part.name.replace(".jsonl.part", f".{i}.jsonl.gz"))).exists():
            i += 1
        gz = alt
    tmp = gz.with_name(gz.name + ".tmp")
    n_ok = n_bad = 0
    with open(part, "r", encoding="utf-8", errors="replace") as src, gzip.open(tmp, "wt", encoding="utf-8") as dst:
        for line in src:
            if line.endswith("\n") and line.startswith('{"rx":'):
                dst.write(line)
                n_ok += 1
            elif line.strip():
                n_bad += 1
    os.replace(tmp, gz)
    part.unlink()
    log.info("skompresowano %s (%d linii%s)", gz.name, n_ok, f", pominięto {n_bad} urwanych" if n_bad else "")


def _compress_safe(part: Path) -> None:
    try:
        compress_part(part)
    except Exception as e:  # noqa: BLE001 - .part zostaje, spróbujemy przy następnym starcie
        log.error("nie udało się skompresować %s: %s", part, e)


def compress_stale_parts(out: Path) -> None:
    current = utc_now().strftime("%Y%m%dT%H")
    for part in sorted(out.glob("*/ais_*.jsonl.part")):
        if current not in part.name:
            try:
                compress_part(part)
            except Exception as e:  # noqa: BLE001
                log.error("nie udało się skompresować %s: %s", part, e)


# ──────────────────────────────────────────────────────────────────────────
class Stats:
    def __init__(self, out: Path):
        self.out = out
        self.started = utc_now()
        self.total = 0
        self.window = 0
        self.by_type: dict[str, int] = {}
        self.mmsi_window: set[int] = set()
        self.last_msg: dt.datetime | None = None
        self.connects = 0
        self.disconnects = 0
        self.last_error: str | None = None
        self.last_error_utc: dt.datetime | None = None
        self.connected_since: dt.datetime | None = None
        self.window_start = time.monotonic()

    def add(self, t: dt.datetime, mtype: str, mmsi: int | None) -> None:
        self.total += 1
        self.window += 1
        self.by_type[mtype] = self.by_type.get(mtype, 0) + 1
        if mmsi is not None:
            self.mmsi_window.add(mmsi)
        self.last_msg = t

    def report(self) -> None:
        secs = max(time.monotonic() - self.window_start, 1e-6)
        free_mb = shutil.disk_usage(self.out).free // 2**20
        log.info("%.1f msg/s, %d statków w ostatnich %.0f min, razem %d, wolne %d MB",
                 self.window / secs, len(self.mmsi_window), secs / 60, self.total, free_mb)
        if free_mb < MIN_FREE_MB:
            log.warning("MAŁO MIEJSCA NA DYSKU: %d MB", free_mb)
        status = {
            "updated_utc": iso_ms(utc_now()),
            "started_utc": iso_ms(self.started),
            "last_message_utc": iso_ms(self.last_msg) if self.last_msg else None,
            "messages_total": self.total,
            "messages_by_type": self.by_type,
            "rate_msg_s_last_window": round(self.window / secs, 2),
            "unique_mmsi_last_window": len(self.mmsi_window),
            "connects": self.connects,
            "disconnects": self.disconnects,
            "connected_since_utc": iso_ms(self.connected_since) if self.connected_since else None,
            "last_error": self.last_error,
            "last_error_utc": iso_ms(self.last_error_utc) if self.last_error_utc else None,
            "disk_free_mb": free_mb,
            "bbox_lon_lat": BALTIC_BBOX,
            "message_types": MESSAGE_TYPES,
        }
        tmp = self.out / "status.json.tmp"
        tmp.write_text(json.dumps(status, indent=1, ensure_ascii=False))
        os.replace(tmp, self.out / "status.json")
        self.window = 0
        self.mmsi_window.clear()
        self.window_start = time.monotonic()


# ──────────────────────────────────────────────────────────────────────────
def subscription(key: str) -> str:
    lon0, lat0, lon1, lat1 = BALTIC_BBOX
    return json.dumps({
        "APIKey": key,
        "BoundingBoxes": [[[lat0, lon0], [lat1, lon1]]],  # aisstream: [lat, lon]
        "FilterMessageTypes": MESSAGE_TYPES,
    })


async def session(key: str, writer: HourlyWriter, stats: Stats) -> None:
    """Jedno połączenie: subskrypcja i odbiór do zerwania. Rzuca wyjątek przy problemie."""
    async with connect(URL, open_timeout=20, ping_interval=30, ping_timeout=30,
                       max_size=2**20, close_timeout=5) as ws:
        await ws.send(subscription(key))      # aisstream wymaga subskrypcji w ciągu 3 s
        stats.connects += 1
        stats.connected_since = utc_now()
        log.info("połączono, subskrypcja wysłana")
        while True:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=STALL_TIMEOUT_S)
            except asyncio.TimeoutError:
                raise RuntimeError(f"brak wiadomości przez {STALL_TIMEOUT_S} s")
            if isinstance(raw, bytes):
                raw = raw.decode("utf-8", errors="replace")
            raw = raw.strip()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                log.warning("niepoprawny JSON, pomijam: %.120s", raw)
                continue
            if "error" in msg:  # np. zły klucz albo za wolny odbiór
                raise RuntimeError(f"aisstream error: {msg['error']}")
            t = utc_now()
            writer.write(t, f'{{"rx":"{iso_ms(t)}","msg":{raw}}}\n')
            meta = msg.get("MetaData") or {}
            stats.add(t, msg.get("MessageType", "?"), meta.get("MMSI"))


async def run(key: str, out: Path, duration: float | None) -> None:
    writer = HourlyWriter(out)
    stats = Stats(out)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)
    if duration:
        loop.call_later(duration, stop.set)

    async def periodic():
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=STATS_EVERY_S)
            except asyncio.TimeoutError:
                pass
            writer.flush()
            stats.report()

    async def connector():
        backoff = BACKOFF_MIN_S
        while not stop.is_set():
            t0 = time.monotonic()
            try:
                await session(key, writer, stats)
            except asyncio.CancelledError:
                raise
            except InvalidStatus as e:
                stats.last_error = f"HTTP {e.response.status_code}"
            except (ConnectionClosed, OSError, RuntimeError, asyncio.TimeoutError) as e:
                stats.last_error = f"{type(e).__name__}: {e}"
            except Exception as e:  # noqa: BLE001 - rejestrator nie może paść
                stats.last_error = f"{type(e).__name__}: {e}"
                log.exception("nieoczekiwany błąd")
            stats.disconnects += 1
            stats.last_error_utc = utc_now()
            stats.connected_since = None
            writer.flush()
            if time.monotonic() - t0 > STABLE_AFTER_S:
                backoff = BACKOFF_MIN_S
            delay = backoff * random.uniform(0.7, 1.3)
            log.warning("rozłączono (%s), ponowna próba za %.0f s", stats.last_error, delay)
            try:
                await asyncio.wait_for(stop.wait(), timeout=delay)
            except asyncio.TimeoutError:
                pass
            backoff = min(backoff * 2, BACKOFF_MAX_S)

    tasks = [asyncio.create_task(connector()), asyncio.create_task(periodic())]
    await stop.wait()
    log.info("zatrzymywanie...")
    for t in tasks:
        t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    writer.close()
    stats.report()
    log.info("koniec, zapisano %d wiadomości", stats.total)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Rejestrator AIS (aisstream.io) dla Bałtyku")
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "ais" / "raw")
    ap.add_argument("--duration", type=float, help="nagrywaj N sekund i zakończ (test)")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args(argv)

    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s", datefmt="%Y-%m-%dT%H:%M:%S")
    a.out.mkdir(parents=True, exist_ok=True)
    key = load_api_key()
    log.info("zapis do %s, bbox %s, typy %s", a.out, BALTIC_BBOX, ",".join(MESSAGE_TYPES))
    compress_stale_parts(a.out)
    asyncio.run(run(key, a.out, a.duration))
    return 0


if __name__ == "__main__":
    sys.exit(main())
