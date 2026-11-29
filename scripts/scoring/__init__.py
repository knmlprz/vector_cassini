"""
Silnik zamrożonego wyniku (Cable Risk Score) dla V.E.C.T.O.R. Maritime.

Moduły:
  trajectories.py  czyszczenie trajektorii AIS, statystyki odstępów raportów, gęstość danych
  context.py       kontekst punktu: najbliższy kabel/rurociąg, głębokość EMODnet, pułapki, stan morza
  features.py      cztery cechy ciągnięcia kotwicy (epizody w buforze obiektu) i integralność pozycji
  score.py         funkcje pożądania, Cable Risk Score, kategoria, poziom dowodu, uzasadnienie
  run_scoring.py   CLI: ślady -> alerts_deck.json z wynikami

Wszystkie progi, wagi i stałe pochodzą z aktywnego configu (CONFIG_PATH; każdy parametr z wpisem w „rationale”).
Aktywny = config/scoring_config_v1.1.json (od 29.11.2026, po walidacji v1.1). config/scoring_config.json to v1.0,
pre-rejestracja, bez zmian (PRE_REGISTERED_PATH); ocenia się nim przez --config.
W kodzie nie ma liczb magicznych poza jednostkami (węzeł = 1852 m/h, sekundy w godzinie).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PRE_REGISTERED_PATH = ROOT / "config" / "scoring_config.json"   # v1.0.0, bez zmian
CONFIG_PATH = ROOT / "config" / "scoring_config_v1.1.json"       # aktywny: wynik w aplikacji

# klucze configu, które nie są parametrami (metadane i opisy dla UI)
META_KEYS = {"version", "frozen", "frozen_note", "aggregation", "dimensions", "features", "rationale", "supersedes", "changes_from_previous"}


def load_config(path: Path | None = None) -> dict[str, Any]:
    return json.loads((path or CONFIG_PATH).read_text(encoding="utf-8"))


def param_paths(cfg: dict[str, Any]) -> list[str]:
    """Ścieżki (z kropkami) wszystkich liści-parametrów configu, bez metadanych."""
    out: list[str] = []

    def walk(node: Any, prefix: str) -> None:
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, f"{prefix}.{k}" if prefix else k)
        else:
            out.append(prefix)

    for k, v in cfg.items():
        if k not in META_KEYS:
            walk(v, k)
    return out


def ais_classes(cfg: dict[str, Any]) -> list[str]:
    """Klasy AIS oceniane przez config (v1.0 nie ma klucza input: tylko klasa A)."""
    return list(cfg.get("input", {}).get("ais_classes", ["A"]))


def missing_rationale(cfg: dict[str, Any]) -> list[str]:
    """Parametry bez uzasadnienia: liść jest pokryty, gdy on albo któryś z jego przodków ma wpis w rationale."""
    rat = cfg.get("rationale", {})
    missing = []
    for p in param_paths(cfg):
        parts = p.split(".")
        if not any(".".join(parts[:i]) in rat for i in range(1, len(parts) + 1)):
            missing.append(p)
    return missing
