import type { RouteQuality, SeabedKind, SeabedState } from "./data/seabed";
import type { FeatureBasis, FeatureId } from "./data/contract";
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

/** Poziom ryzyka wg progów z scoring_config.json (thresholds.high / thresholds.alert). */
export function riskLevel(score: number, th: { alert: number; high: number }): { label: string; color: string; cls: string } {
  if (score >= th.high) return { label: "wysokie", color: "#ef4444", cls: "risk-high" };
  if (score >= th.alert) return { label: "średnie", color: "#f59e0b", cls: "risk-med" };
  return { label: "niskie", color: "#64748b", cls: "risk-low" };
}

export const FEATURE_LABEL: Record<FeatureId, string> = {
  speed_drop: "Spadek prędkości",
  heading_divergence: "Rozjazd kursu dziobu i COG",
  slow_distance: "Odcinek z obniżoną prędkością nad kablem",
  speed_jitter: "Wahania prędkości",
};

export const FEATURE_BASIS_LABEL: Record<FeatureBasis, string> = {
  real: "prawdziwy AIS",
  reconstructed: "trasa odtworzona",
  synthetic: "dane przykładowe",
  missing: "brak danych",
};

// ── infrastruktura z danych źródłowych (lib/data/seabed.ts) ─────

export const SEABED_COLOR: Record<SeabedKind, string> = {
  power: ASSET_COLOR.power,
  telecom: ASSET_COLOR.telecom,
  cable: "#a5b4fc",
  pipeline: ASSET_COLOR.gas,
};

export const SEABED_KIND_LABEL: Record<SeabedKind, string> = {
  power: "Kabel energetyczny",
  telecom: "Kabel telekomunikacyjny",
  cable: "Kabel (typ nieokreślony)",
  pipeline: "Rurociąg",
};

export const SEABED_STATE_LABEL: Record<SeabedState, string> = {
  active: "czynny",
  inactive: "nieczynny",
  planned: "planowany / w budowie",
  unknown: "stan nieznany",
};

export const ROUTE_QUALITY_LABEL: Record<RouteQuality, string> = {
  reported: "trasa zgłoszona przez operatora / urząd",
  schematic: "trasa schematyczna (poglądowa, nie z pomiarów)",
  planned: "trasa planowana (decyzja lokalizacyjna)",
  permit: "trasa z pozwolenia Urzędu Morskiego (przebieg projektowy)",
  community: "trasa z OpenStreetMap (mapowanie społeczności, ODbL)",
  reconstructed: "trasa zrekonstruowana z raportów",
};
