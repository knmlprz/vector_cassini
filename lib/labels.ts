import type { AssetKind, Evidence, IncidentType, RiskCategory, Severity, ShipType } from "./types";

export const SHIP_TYPE_LABEL: Record<ShipType, string> = {
  cargo: "Drobnicowiec / masowiec",
  tanker: "Tankowiec",
  passenger: "Prom pasażerski",
  fishing: "Kuter rybacki",
  tug: "Holownik",
  other: "Inny",
};

export const SHIP_COLOR: Record<ShipType, string> = {
  cargo: "#86efac",
  tanker: "#fde047",
  passenger: "#93c5fd",
  fishing: "#f9a8d4",
  tug: "#cbd5e1",
  other: "#cbd5e1",
};

export const ASSET_COLOR: Record<AssetKind, string> = {
  power: "#7dd3fc",
  telecom: "#c084fc",
  gas: "#fb923c",
};

export const ASSET_KIND_LABEL: Record<AssetKind, string> = {
  power: "Kabel energetyczny",
  telecom: "Kabel telekomunikacyjny",
  gas: "Gazociąg",
};

export const INCIDENT_LABEL: Record<IncidentType, string> = {
  ANCHOR_DRAG: "Ciągnięcie kotwicy",
  AIS_GAP: "Wyłączony AIS",
  AIS_SPOOF: "Fałszowanie AIS",
  LOITERING: "Krążenie nad obiektem",
  FISHING: "Połów nad kablem",
};

export const EVIDENCE_LABEL: Record<Evidence, string> = {
  AIS_ONLY: "Tylko AIS",
  RADAR_CONFIRMED: "Potwierdzone radarem",
  DARK: "Ciemny statek",
  SPOOF: "Podejrzenie fałszowania",
};

export const EVIDENCE_HINT: Record<Evidence, string> = {
  AIS_ONLY: "Wynik oparty wyłącznie na danych AIS.",
  RADAR_CONFIRMED: "Echo Sentinel-1 zgodne z pozycją AIS.",
  DARK: "Echo Sentinel-1 bez odpowiadającego sygnału AIS.",
  SPOOF: "AIS i echo Sentinel-1 w różnych miejscach.",
};

export const CATEGORY_LABEL: Record<RiskCategory, string> = {
  anomaly: "Anomalia",
  accidental: "Ryzyko przypadkowe",
  normal: "Ruch normalny",
  trap: "Pułapka (legalny postój)",
};

export const SEVERITY_COLOR: Record<Severity, string> = {
  high: "#ef4444",
  medium: "#f59e0b",
  low: "#94a3b8",
};

export function riskLevel(score: number): { label: string; color: string; cls: string } {
  if (score >= 0.7) return { label: "wysokie", color: "#ef4444", cls: "risk-high" };
  if (score >= 0.4) return { label: "średnie", color: "#f59e0b", cls: "risk-med" };
  return { label: "niskie", color: "#64748b", cls: "risk-low" };
}
