import type { RouteQuality, SeabedKind, SeabedState } from "./data/seabed";
import type { FeatureBasis, FeatureId } from "./data/contract";
import type { AssetKind, Evidence, IncidentType, RiskCategory, Severity, ShipType } from "./types";

export const SHIP_TYPE_LABEL: Record<ShipType, string> = {
  cargo: "Cargo / bulk carrier",
  tanker: "Tanker",
  passenger: "Passenger ferry",
  fishing: "Fishing vessel",
  tug: "Tug",
  other: "Other",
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
  power: "Power cable",
  telecom: "Telecom cable",
  gas: "Gas pipeline",
};

export const INCIDENT_LABEL: Record<IncidentType, string> = {
  ANCHOR_DRAG: "Anchor drag",
  AIS_GAP: "AIS switched off",
  AIS_SPOOF: "AIS spoofing",
  LOITERING: "Loitering over asset",
  FISHING: "Fishing over cable",
};

export const EVIDENCE_LABEL: Record<Evidence, string> = {
  AIS_ONLY: "AIS only",
  RADAR_CONFIRMED: "Radar confirmed",
  DARK: "Dark vessel",
  SPOOF: "Suspected spoofing",
};

export const EVIDENCE_HINT: Record<Evidence, string> = {
  AIS_ONLY: "Score based on AIS data only.",
  RADAR_CONFIRMED: "Sentinel-1 echo matches the AIS position.",
  DARK: "Sentinel-1 echo with no matching AIS signal.",
  SPOOF: "AIS and the Sentinel-1 echo are in different places.",
};

export const CATEGORY_LABEL: Record<RiskCategory, string> = {
  anomaly: "Anomaly",
  accidental: "Accidental risk",
  normal: "Normal traffic",
  trap: "Normal-traffic zone",
};

export const SEVERITY_COLOR: Record<Severity, string> = {
  high: "#ef4444",
  medium: "#f59e0b",
  low: "#94a3b8",
};

/** Poziom ryzyka wg progów z scoring_config.json (thresholds.high / thresholds.alert). */
export function riskLevel(score: number, th: { alert: number; high: number }): { label: string; color: string; cls: string } {
  if (score >= th.high) return { label: "high", color: "#ef4444", cls: "risk-high" };
  if (score >= th.alert) return { label: "medium", color: "#f59e0b", cls: "risk-med" };
  return { label: "low", color: "#64748b", cls: "risk-low" };
}

export const FEATURE_LABEL: Record<FeatureId, string> = {
  speed_drop: "Speed drop",
  heading_divergence: "Heading vs COG divergence",
  slow_distance: "Slow-speed distance over cable",
  speed_jitter: "Speed jitter",
};

export const FEATURE_BASIS_LABEL: Record<FeatureBasis, string> = {
  real: "real AIS",
  reconstructed: "reconstructed track",
  synthetic: "sample data",
  missing: "no data",
};

// ── infrastruktura z danych źródłowych (lib/data/seabed.ts) ─────

export const SEABED_COLOR: Record<SeabedKind, string> = {
  power: ASSET_COLOR.power,
  telecom: ASSET_COLOR.telecom,
  cable: "#a5b4fc",
  pipeline: ASSET_COLOR.gas,
};

export const SEABED_KIND_LABEL: Record<SeabedKind, string> = {
  power: "Power cable",
  telecom: "Telecom cable",
  cable: "Cable (type unknown)",
  pipeline: "Pipeline",
};

export const SEABED_STATE_LABEL: Record<SeabedState, string> = {
  active: "in service",
  inactive: "out of service",
  planned: "planned / under construction",
  unknown: "status unknown",
};

export const ROUTE_QUALITY_LABEL: Record<RouteQuality, string> = {
  reported: "route reported by operator / authority",
  schematic: "schematic route (indicative, not surveyed)",
  planned: "planned route (siting decision)",
  permit: "route from Maritime Office permit (design alignment)",
  community: "route from OpenStreetMap (community mapping, ODbL)",
  reconstructed: "route reconstructed from reports",
};

/** Skala Hs (m) dla opcjonalnej warstwy fal: spokojnie → próg radaru dla małych łodzi (2 m) → sztorm. */
const HS_STOPS: [number, [number, number, number]][] = [
  [0, [12, 74, 110]],
  [1, [14, 165, 233]],
  [2, [250, 204, 21]],
  [3.5, [239, 68, 68]],
];
export function hsColor(v: number): string {
  for (let i = 1; i < HS_STOPS.length; i++) {
    const [b, cb] = HS_STOPS[i];
    const [a, ca] = HS_STOPS[i - 1];
    if (v <= b || i === HS_STOPS.length - 1) {
      const f = Math.max(0, Math.min(1, (v - a) / (b - a)));
      return `rgb(${ca.map((x, k) => Math.round(x + (cb[k] - x) * f)).join(",")})`;
    }
  }
  return "rgb(239,68,68)";
}
export const HS_LEGEND = `linear-gradient(90deg, ${HS_STOPS.map(([v, c]) => `rgb(${c.join(",")}) ${(v / 3.5) * 100}%`).join(", ")})`;
