/**
 * Kontrakt plików w public/data/ (format „na drucie”).
 *
 * Te same pliki produkuje generator danych przykładowych (scripts/mock/build_mock.ts)
 * i docelowy pipeline w Pythonie. UI czyta je wyłącznie przez lib/data/snapshot.ts,
 * więc podmiana mocka na prawdziwe dane nie wymaga zmian w komponentach.
 *
 * Konwencje: snake_case, czasy jako ISO 8601 UTC („…Z”), współrzędne w stopniach WGS84,
 * prędkości w węzłach, kursy w stopniach. Punkty śladów jako krotki (TrackRow) dla rozmiaru pliku.
 * Zmiana niekompatybilna wstecz = podbicie SCHEMA_VERSION.
 */

export const SCHEMA_VERSION = 1;

export type WireShipType = "cargo" | "tanker" | "passenger" | "fishing" | "tug" | "other";
export type WireEvidence = "AIS_ONLY" | "RADAR_CONFIRMED" | "DARK" | "SPOOF";
export type WireCategory = "anomaly" | "accidental" | "normal" | "trap";
export type WireIncidentType = "ANCHOR_DRAG" | "AIS_GAP" | "AIS_SPOOF" | "LOITERING" | "FISHING";
export type WireSeverity = "high" | "medium" | "low";
export type SarMatch = "ok" | "dark" | "spoof";

/**
 * Skąd pochodzi wartość cechy kotwicy (zarys, sekcja 4.4):
 * real = policzona na prawdziwym AIS, reconstructed = na trasie odtworzonej z raportów,
 * synthetic = dane przykładowe, missing = brak danych (cecha nie zeruje wyniku).
 */
export type FeatureBasis = "real" | "reconstructed" | "synthetic" | "missing";
export type FeatureId = "speed_drop" | "heading_divergence" | "slow_distance" | "speed_jitter";

/** [t (unix s), lat, lon, sog_kn, cog_deg, ais (1 = nadaje, 0 = cisza), ais_lat?, ais_lon?]
 *  ais_lat/ais_lon tylko gdy pozycja raportowana różni się od rzeczywistej/odtworzonej (fałszowanie). */
export type TrackRow =
  | [number, number, number, number, number, 0 | 1]
  | [number, number, number, number, number, 0 | 1, number, number];

// ── alerts_deck.json ────────────────────────────────────────────
export interface AlertsDeckFile {
  schema_version: number;
  snapshot_utc: string;
  /** Początek okna śladów w tracks/snapshot.json. */
  window_start_utc: string;
  /** true = dane przykładowe (fikcyjne statki), UI pokazuje to w nagłówku. */
  synthetic: boolean;
  generator: string;
  scoring_config_version: string;
  vessels: WireVessel[];
  sar_passes: WireSarPass[];
}

export interface WireVessel {
  id: string;
  name: string;
  mmsi: string;
  imo: string | null;
  callsign: string;
  flag: string;
  ship_type: WireShipType;
  length_m: number;
  beam_m: number;
  draught_m: number;
  destination: string | null;
  eta_utc: string | null;
  built: number | null;
  nav_status: string;
  /** Stan w chwili snapshotu. */
  position: { lat: number; lon: number; sog_kn: number; cog_deg: number; ais: "on" | "off"; last_ais_utc: string };
  risk: {
    score: number;
    dims: { proximity: number; anchor_reach: number; behavior: number; trap_distance: number };
    category: WireCategory;
    reasons: string[];
    features: Record<FeatureId, FeatureBasis>;
  };
  evidence: WireEvidence;
  blind_spots: string[];
  incidents: WireIncident[];
}

export interface WireIncident {
  id: string;
  type: WireIncidentType;
  title: string;
  start_utc: string;
  end_utc: string;
  ongoing: boolean;
  asset_ids: string[];
  severity: WireSeverity;
  evidence: WireEvidence;
  summary: string;
  metrics: [string, string][];
  events: { t_utc: string; kind: "speed" | "cable" | "sar" | "ais" | "info"; text: string }[];
  /** Ślad wokół incydentu (może być starszy niż okno snapshotu). */
  track: TrackRow[];
  /** true = trasa odtworzona (np. benchmark z raportów), a nie nagrany AIS. */
  track_reconstructed: boolean;
  sar: { t_utc: string; satellite: string; lat: number; lon: number; match: SarMatch; ais_lat?: number; ais_lon?: number }[];
  status: string;
}

export interface WireSarPass {
  id: string;
  t_utc: string;
  satellite: string;
  /** Obrys sceny, kolejność GeoJSON: [lon, lat]. */
  footprint: [number, number][];
  detections: { vessel_id: string | null; lat: number; lon: number; match: SarMatch; ais_lat?: number; ais_lon?: number }[];
}

// ── tracks/snapshot.json ────────────────────────────────────────
export interface TracksFile {
  schema_version: number;
  snapshot_utc: string;
  columns: string[];
  vessels: Record<string, TrackRow[]>;
}

// ── scoring_config.json ─────────────────────────────────────────
export interface ScoringConfigFile {
  version: string;
  frozen: boolean;
  frozen_note: string;
  aggregation: "weighted_geometric_mean";
  floor: number;
  weights: { proximity: number; anchor_reach: number; behavior: number; trap_distance: number };
  trap_zeroes_score: boolean;
  thresholds: { alert: number; high: number };
  dimensions: Record<string, string>;
  features: Record<FeatureId, string>;
}

// ── manifest.json ───────────────────────────────────────────────
export interface ManifestFile {
  schema_version: number;
  generated_utc: string;
  snapshot_utc: string | null;
  synthetic: boolean | null;
  git: { commit: string | null; dirty: boolean | null; branch: string | null };
  scoring_config: { version: string | null; sha256: string; frozen: boolean | null; committed_in: string | null; modified_since_commit: boolean | null };
  files: { path: string; bytes: number; sha256: string }[];
  sources: Record<string, unknown>;
}

// ── cables.geojson (generuje scripts/fetch_seabed_data.py) ───────
export type SeabedKind = "power" | "telecom" | "cable" | "pipeline";
export type RouteQuality = "reported" | "schematic" | "planned" | "permit" | "community" | "reconstructed";

export interface CableProps {
  /** Stabilne id linii: prefiks źródła + id obiektu w źródle (np. „osm-hvdc-estlink-2”). */
  id: string;
  name: string | null;
  kind: SeabedKind;
  source: string;
  route_quality: RouteQuality;
  medium?: string | null;
  status?: string | null;
  length_km: number;
  /** Id obiektu z rejestru config/assets.json albo null. */
  asset_id?: string | null;
}

export type CableGeometry =
  | { type: "LineString"; coordinates: [number, number][] }
  | { type: "MultiLineString"; coordinates: [number, number][][] };

export interface CablesFile {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: CableProps; geometry: CableGeometry | null }[];
}

// ── assets.json (generuje scripts/fetch_seabed_data.py z config/assets.json) ──
export interface WireAsset {
  id: string;
  name: string;
  kind: "power" | "telecom" | "gas";
  operator: string | null;
  year: number | null;
  note: string | null;
  benchmark: { label: string; corridor: [number, number, number, number] } | null;
  state: "active" | "inactive";
  status: "FOUND" | "MISSING";
  line_ids: string[];
  sources: string[];
  route_quality: RouteQuality[];
  length_km: number | null;
}

export interface AssetsFile {
  schema_version: number;
  generated_utc: string;
  registry: string;
  assets: WireAsset[];
}
