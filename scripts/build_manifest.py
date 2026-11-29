#!/usr/bin/env python3
"""
V.E.C.T.O.R. Maritime: public/data/manifest.json (ostatni krok pipeline'u).

Scala w jeden plik to, co aplikacja pokazuje jako pochodzenie danych:
  - czas snapshotu i flaga „dane syntetyczne” (z alerts_deck.json),
  - commit repozytorium i czy drzewo robocze było czyste,
  - scoring_config.json: wersja, SHA-256, flaga frozen, commit, w którym plik źródłowy
    (config/scoring_config*.json, którego kopią jest public/data/scoring_config.json; dziś v1.1) ostatnio zmieniono,
    i czy od tego commitu był zmieniany
    (pre-rejestracja progów, zarys sekcja 3 i 6); ostrzeżenie, gdy kopia w public/data/ się różni,
  - snapshot_time, config_commit i zakres nagrania AIS (ais_snapshot_summary.json) albo notatka ais_recording_insufficient,
  - lista plików danych z rozmiarem i SHA-256 (odtwarzalność),
  - źródła i licencje z manifestów cząstkowych (manifest_*.json, sar_passes.json, sar_detections.json, sea_state.json).

Tylko biblioteka standardowa. Uruchom po każdym kroku, który zmienia public/data/:
    python3 scripts/build_manifest.py
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
OUT = DATA / "manifest.json"
CONFIG = DATA / "scoring_config.json"
# źródło progów (pre-rejestracja): config/scoring_config.json; public/data/ ma jego kopię bajt w bajt
# źródło = ten config/scoring_config*.json, którego kopią bajt w bajt jest public/data/scoring_config.json
# (aktywny: v1.1, config/scoring_config_v1.1.json; v1.0 = config/scoring_config.json bez zmian)
CONFIG_ACTIVE = ROOT / "config" / "scoring_config_v1.1.json"
SCHEMA_VERSION = 1

# pliki, z których bierzemy tylko metadane źródła (nie całą treść)
SOURCE_META_KEYS = ("generated_utc", "source", "sources", "license", "licenses", "note", "script", "method")


def git(*args: str) -> str | None:
    try:
        r = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_json(p: Path) -> dict | None:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        print(f"[manifest] pomijam {p.name}: {e}", file=sys.stderr)
        return None


def git_info() -> dict:
    commit = git("rev-parse", "HEAD")
    status = git("status", "--porcelain")
    return {
        "commit": commit,
        "dirty": None if status is None else bool(status),
        "branch": git("rev-parse", "--abbrev-ref", "HEAD") if commit else None,
    }


def config_source() -> Path:
    if CONFIG.exists():
        h = sha256(CONFIG)
        for p in sorted((ROOT / "config").glob("scoring_config*.json")):
            if sha256(p) == h:
                return p
    return CONFIG_ACTIVE


def config_info() -> dict:
    src = config_source()
    if src != CONFIG and sha256(src) != sha256(CONFIG):
        print(
            f"[manifest] UWAGA: {CONFIG.relative_to(ROOT)} różni się od {src.relative_to(ROOT)}. "
            "Uruchom python3 scripts/scoring/run_scoring.py.",
            file=sys.stderr,
        )
    cfg = load_json(CONFIG) or {}
    rel = src.relative_to(ROOT).as_posix()
    committed_in = git("log", "-1", "--format=%H", "--", rel) or None
    modified = None
    if committed_in:
        # różnica względem HEAD (zmiany w indeksie albo w drzewie roboczym)
        diff = git("diff", "HEAD", "--name-only", "--", rel)
        modified = bool(diff) if diff is not None else None
    return {
        "version": cfg.get("version"),
        "sha256": sha256(CONFIG),
        "frozen": cfg.get("frozen"),
        "committed_in": committed_in,
        "modified_since_commit": modified,
        "source_file": rel,
    }


def sources() -> dict:
    out: dict = {}
    for p in sorted(DATA.glob("manifest_*.json")):
        m = load_json(p)
        if m is not None:
            out[p.stem.removeprefix("manifest_")] = m
    for name in ("sar_passes.json", "sar_detections.json", "sea_state.json", "optical_context.json"):
        p = DATA / name
        if p.exists():
            m = load_json(p)
            if isinstance(m, dict):
                out[p.stem] = {k: m[k] for k in SOURCE_META_KEYS if k in m}
    return out


def main() -> int:
    if not CONFIG.exists():
        print(f"[manifest] brak {CONFIG.relative_to(ROOT)}", file=sys.stderr)
        return 1
    deck = load_json(DATA / "alerts_deck.json") or {}
    files = [
        {"path": p.relative_to(DATA).as_posix(), "bytes": p.stat().st_size, "sha256": sha256(p)}
        for p in sorted(DATA.rglob("*"))
        if p.is_file() and p != OUT
    ]
    manifest = {
        "schema_version": SCHEMA_VERSION,
        "generated_utc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "snapshot_utc": deck.get("snapshot_utc"),
        "synthetic": deck.get("synthetic"),
        "git": git_info(),
        "scoring_config": config_info(),
        "files": files,
        "sources": sources(),
    }
    # PROMPT_04: czas snapshotu, commit zamrożonego configu i zakres nagrania AIS (albo notatka o mocku)
    manifest["snapshot_time"] = deck.get("snapshot_utc")
    manifest["config_commit"] = manifest["scoring_config"]["committed_in"]
    ais = load_json(DATA / "ais_snapshot_summary.json") if (DATA / "ais_snapshot_summary.json").exists() else None
    notes = []
    if ais:
        manifest["ais_recording"] = {k: ais.get(k) for k in (
            "status", "recorded_start_utc", "recorded_end_utc", "hours_covered", "gaps", "messages_total", "unique_mmsi_position", "vessels_kept")}
        if ais.get("status") != "ok":
            notes.append("ais_recording_insufficient")
    manifest["notes"] = notes
    if deck.get("scoring_config_version") != manifest["scoring_config"]["version"]:
        print(
            f"[manifest] UWAGA: alerts_deck.json policzono z configu {deck.get('scoring_config_version')!r}, "
            f"a scoring_config.json ma wersję {manifest['scoring_config']['version']!r}. Przelicz wynik.",
            file=sys.stderr,
        )
    OUT.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    g = manifest["git"]
    print(
        f"[manifest] {OUT.relative_to(ROOT)} · snapshot {manifest['snapshot_utc']} · {len(files)} plików · "
        f"commit {(g['commit'] or 'brak')[:10]}{' (zmiany niezacommitowane)' if g['dirty'] else ''}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
