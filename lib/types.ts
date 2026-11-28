import type { LL } from "./geo";

export type ShipType = "cargo" | "tanker" | "passenger" | "fishing" | "tug" | "other";
export type AisState = "on" | "off";

/**
 * Stan statku w chwili t.
 * lat/lon — pozycja rzeczywista (w danych przykładowych znana; w realu tylko z SAR / rekonstrukcji).
 * aLat/aLon — pozycja raportowana w AIS (różni się przy fałszowaniu).
 * kLat/kLon/kT — ostatnia znana pozycja AIS (gdy AIS wyłączony).
 */
export interface ShipState {
  t: number;
  lat: number;
  lon: number;
  sog: number;
  cog: number;
  ais: AisState;
  aLat: number;
  aLon: number;
  kLat: number;
  kLon: number;
  kT: number;
}

export type TrackPoint = ShipState;

export type IncidentType = "ANCHOR_DRAG" | "AIS_GAP" | "AIS_SPOOF" | "LOITERING" | "FISHING";
export type Evidence = "AIS_ONLY" | "RADAR_CONFIRMED" | "DARK" | "SPOOF";
export type Severity = "high" | "medium" | "low";

export interface IncidentEvent {
  t: number;
  kind: "speed" | "cable" | "sar" | "ais" | "info";
  text: string;
}

export interface SarHit {
  t: number;
  sat: string;
  lat: number;
  lon: number;
  match: "ok" | "dark" | "spoof";
  aisLat?: number;
  aisLon?: number;
}

export interface Incident {
  id: string;
  shipId: string;
  type: IncidentType;
  title: string;
  start: number;
  end: number;
  ongoing: boolean;
  assetIds: string[];
  severity: Severity;
  evidence: Evidence;
  summary: string;
  metrics: [string, string][];
  events: IncidentEvent[];
  track: TrackPoint[];
  sar: SarHit[];
  status: string;
}

export interface RiskDims {
  proximity: number;
  anchor: number;
  behavior: number;
  trap: number;
}

export type RiskCategory = "anomaly" | "accidental" | "normal" | "trap";

export interface Risk {
  score: number;
  dims: RiskDims;
  category: RiskCategory;
  reasons: string[];
}

export interface Ship {
  id: string;
  name: string;
  mmsi: string;
  imo: string;
  callsign: string;
  flag: string;
  type: ShipType;
  length: number;
  beam: number;
  draught: number;
  destination: string;
  eta: string;
  built: number;
  navStatus: string;
  risk: Risk;
  evidence: Evidence;
  incidents: Incident[];
  stateAt: (t: number) => ShipState;
}

export type AssetKind = "power" | "telecom" | "gas";

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  operator: string;
  status: string;
  inactive?: boolean;
  /** Źródło przebiegu, gdy nie jest przybliżony (np. „OpenStreetMap”). */
  source?: string;
  year: number;
  line: LL[];
  lengthKm: number;
}

export interface SarDetection {
  shipId: string | null;
  lat: number;
  lon: number;
  match: "ok" | "dark" | "spoof";
  aisLat?: number;
  aisLon?: number;
}

export interface SarPass {
  id: string;
  t: number;
  sat: string;
  poly: LL[];
  detections: SarDetection[];
}
