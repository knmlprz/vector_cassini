import type { RouteQuality, SeabedKind, SeabedState } from "./data/seabed";
import type { FeatureBasis, FeatureId, WireDensity, WireEvidenceTier, WireOpticalSceneStatus } from "./data/contract";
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

/** Kolor odznaki kategorii na karcie alertu. */
export const CATEGORY_COLOR: Record<RiskCategory, string> = {
  anomaly: "#f97316",
  accidental: "#eab308",
  normal: "#94a3b8",
  trap: "#34d399",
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

/** Na czym opiera się alert: na policzonym zachowaniu statku czy wyłącznie na położeniu (zachowanie = neutralne 0.5). */
export const BEHAVIOUR_BASIS = {
  backed: { short: "Behaviour", label: "Behaviour-backed", hint: "At least one AIS behaviour feature was computed and feeds the score." },
  position: {
    short: "Position only",
    label: "Behaviour: not computable (sparse AIS)",
    hint: "No AIS behaviour feature could be computed, so behaviour counts as neutral 0.50. The alert rests on proximity, anchor reach and zone clearance only.",
  },
} as const;

/** Wynik na suficie all_null_score_cap (config v1.1): wiele statków ma wtedy tę samą wartość. */
export const SCORE_CAP = {
  short: "cap",
  hint: (cap: string, high: string) =>
    `Score capped at ${cap}, just below High (${high}): no AIS behaviour was computable, and position alone may not reach High under the frozen scoring config. Vessels at the cap are not ranked by score; the list orders them by closest approach.`,
} as const;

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

// ── poziom dowodu z pipeline'u SAR, gęstość danych, tryb śledczy ─

export const EVIDENCE_TIER_LABEL: Record<WireEvidenceTier, string> = {
  ais_only: "AIS only",
  sar_confirmed: "SAR confirmed",
  dark_vessel: "Dark vessel",
  position_integrity_anomaly: "Position integrity anomaly",
};

export const EVIDENCE_TIER_HINT: Record<WireEvidenceTier, string> = {
  ais_only: "No Sentinel-1 echo checked against this vessel; the score rests on AIS alone.",
  sar_confirmed: "A Sentinel-1 echo matches the AIS position.",
  dark_vessel: "A Sentinel-1 echo over the asset with no matching AIS.",
  position_integrity_anomaly: "AIS position and the Sentinel-1 echo disagree (manual review).",
};

export const EVIDENCE_TIER_COLOR: Record<WireEvidenceTier, string> = {
  ais_only: "#94a3b8",
  sar_confirmed: "#22d3ee",
  dark_vessel: "#ef4444",
  position_integrity_anomaly: "#a855f7",
};

// ── kontekst Sentinel-2 po incydencie (optical_context.json) ──

export const OPTICAL_SECTION_LABEL = "After the incident · Copernicus Sentinel-2";

export const OPTICAL_STATUS_LABEL: Record<WireOpticalSceneStatus, string> = {
  measured: "clear: target measured",
  position_only: "haze: position only",
  cloud_over_anchorage: "cloud over the position",
  cloudy_in_catalogue: "cloudy (catalogue)",
  no_data_at_anchorage: "no data at the position (swath edge)",
  no_target: "clear: no target",
};

export const OPTICAL_CAVEAT =
  "An optical image locates a vessel-sized target at the reported position. It does not identify the vessel, says nothing about anchor dragging and does not change the Cable Risk Score.";

export const DENSITY_LABEL: Record<WireDensity, string> = {
  dense: "dense AIS",
  sparse: "sparse AIS",
  reconstructed: "reconstructed",
};

/** Powody braku wartości cechy (null_reason z pipeline'u) prostym językiem. */
export const NULL_REASON_LABEL: Record<string, string> = {
  no_episode: "no episode over an asset",
  no_baseline: "no speed baseline",
  depth_missing: "no depth data",
  sparse_ais: "AIS reports too sparse",
  reconstructed_track: "reconstructed track",
  no_heading: "no heading in AIS",
  rough_sea: "sea too rough",
  too_few_valid_points: "too few valid points",
  not_scored: "crossing not scored",
  features_only_for_top_episode: "published only for the top-scored episode",
  missing_in_file: "missing in file",
};
export const nullReason = (r: string | null | undefined) => (r ? NULL_REASON_LABEL[r] ?? r.replace(/_/g, " ") : "—");


// ── echa Sentinel-1 (sar_detections.json): warstwa mapy, karty dark vessel, wycinek na karcie statku ──

export const SAR_ECHO_COLOR = { matched: "#22d3ee", dark: "#ef4444", ambiguous: "#f59e0b", unexplained: "#94a3b8" } as const;

export const SAR_ECHO_LABEL = {
  matched: "Echo matches AIS",
  dark: "Echo, no AIS, near an asset",
  ambiguous: "Echo, AIS position uncertain",
  unexplained: "Echo, no AIS (not near an asset or low AIS reception)",
} as const;

export const SAR_RESULT_LABEL: Record<string, string> = {
  matched: "matches an AIS position",
  position_integrity_candidate: "AIS position offset beyond tolerance: integrity check",
  unmatched: "no AIS within tolerance",
  unmatched_near_asset: "no AIS within tolerance, near an asset",
  unmatched_no_ais: "no AIS recorded at acquisition time",
  unmatched_ais_ambiguous: "a vessel with an uncertain AIS position could have been here",
  unmatched_low_reception: "no AIS, but AIS reception in this area is partial",
};

export const SAR_RECEPTION_LABEL = { adequate: "AIS reception adequate", partial: "AIS reception partial", none: "no AIS reception" } as const;

export const SAR_SECTION_LABEL = "Seen from space · Copernicus Sentinel-1";
export const DARK_SECTION_LABEL = "Radar echoes without AIS";

export const SAR_CHIP_CAPTION =
  "Radar image subset (VV, ~20 m pixels, radar geometry: north is the arrow, not up). Red ring = echo, cyan cross = AIS position interpolated to the acquisition time. Moving ships are shifted along the satellite track (Doppler), typically by tens to hundreds of metres.";

export const DARK_CAVEAT =
  "Candidate for review, not an accusation. An echo without AIS can also be a vessel without AIS obligation, a fixed structure missing from the masks, or clutter. The Cable Risk Score is not affected.";

export const satLabel = (platform: string | null | undefined) =>
  platform ? platform.replace(/^sentinel-/i, "Sentinel-").replace(/(\d)([a-z])$/i, (_, d, l) => d + l.toUpperCase()) : "Sentinel-1";

/** Karta alertu: skąd trasa kabla i co da pilot (sformułowanie, bez nowych liczb). */
export const CABLE_ROUTE_CONTEXT =
  "Cable route: public data (positional uncertainty: hundreds of metres) · as-laid route from operator: available in pilot";
