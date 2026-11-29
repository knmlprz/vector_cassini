import type { LL } from "./geo";
import type { FeatureBasis, FeatureId, RouteQuality, WireDensity, WireEvidenceTier, WireFeatureValue, WireOpticalSceneStatus } from "./data/contract";

export type ShipType = "cargo" | "tanker" | "passenger" | "fishing" | "tug" | "other";
export type AisState = "on" | "off";

/**
 * Typy w pamięci aplikacji (czasy w ms od epoki). Format plików opisuje lib/data/contract.ts,
 * a mapowanie między nimi robi lib/data/snapshot.ts.
 *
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
  /** Ślad odtworzony z raportów, a nie nagrany AIS (oznaczany w UI). */
  trackReconstructed: boolean;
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
  /** Na jakich danych policzono każdą cechę kotwicy (zarys, sekcja 4.4). */
  features: Record<FeatureId, FeatureBasis>;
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
  /** ms od epoki albo null, gdy statek nie podaje ETA. */
  eta: number | null;
  built: number | null;
  navStatus: string;
  /** Klasa transpondera AIS; undefined = nieznana (benchmark, mock). */
  aisClass?: "A" | "B";
  risk: Risk;
  evidence: Evidence;
  blindSpots: string[];
  incidents: Incident[];
  /** Ślad w oknie snapshotu; stan w chwili t daje stateAt() z lib/track.ts. */
  track: TrackPoint[];
}

/**
 * Statek z polami scoringu z pipeline'u. Osobny typ, bo generator mocka (scripts/mock/) buduje sam Ship;
 * loader (lib/data/snapshot.ts) zawsze zwraca Vessel.
 */
export interface Vessel extends Ship {
  /** Poziom dowodu z pipeline'u SAR (null = pole nieobecne w pliku). */
  evidenceTier: WireEvidenceTier | null;
  /** Epizody policzone w Pythonie (tylko najwyżej punktowane, malejąco). Pusta lista = brak epizodów w pliku. */
  episodes: ScoredEpisode[];
  /** Wartości cech epizodu z najwyższym wynikiem; null = pole nieobecne w pliku. */
  featureValues: Partial<Record<FeatureId, WireFeatureValue>> | null;
  /** Gęstość śladu AIS (null = brak w pliku). */
  density: WireDensity | null;
  /** Benchmark z trasą odtworzoną z raportów; null = statek z snapshotu. */
  benchmark: { windowId: string; reconstructed: boolean; sources: string[] } | null;
  /** Dopasowanie echa Sentinel-1 z pipeline'u (null = brak dopasowania w pliku). */
  sar: import("./data/sar").VesselSar | null;
}

/** Epizod z pipeline'u (scoring_detail.episodes albo validation_report.json → damaged_assets). */
export interface ScoredEpisode {
  /** Id obiektu z rejestru albo id linii z cables.geojson. */
  assetId: string;
  start: number;
  end: number;
  distanceKm: number | null;
  minDistM: number | null;
  score: number;
  /** Skąd wynik: alerts_deck.json albo validation_report.json (epizody na uszkodzonych obiektach benchmarków). */
  source: "alerts_deck" | "validation_report";
}

export type AssetKind = "power" | "telecom" | "gas";

/** Chroniony obiekt z rejestru config/assets.json; geometria wyłącznie ze źródeł (cables.geojson). */
export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  operator: string | null;
  year: number | null;
  inactive: boolean;
  note: string | null;
  /** Etykieta incydentu walidacyjnego, jeśli obiekt jest benchmarkiem. */
  benchmark: string | null;
  sources: string[];
  quality: RouteQuality[];
  lineIds: string[];
  /** Wszystkie linie obiektu (np. odcinek DE z BSH i cała trasa schematyczna). */
  parts: LL[][];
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
  /** Przelot wymyślony na potrzeby scenariusza (mock), a nie scena z katalogu CDSE. */
  synthetic: boolean;
  poly: LL[];
  detections: SarDetection[];
}

/** Scena Sentinel-2 w kontekście po incydencie (optical_context.json). */
export interface OpticalScene {
  itemId: string;
  t: number;
  status: WireOpticalSceneStatus;
  sunElevationDeg: number;
  cloudPct: number;
  clearWater: number | null;
  target: { lat: number; lon: number; distM: number; lengthM: number | null; widthM: number | null } | null;
  /** Pełne URL-e (z bazą danych), gotowe do <img src>. */
  chipZoom: string | null;
  chipContext: string | null;
}

/** Gdzie według źródeł stał statek po incydencie i co widać na zdjęciach Sentinel-2. Nie zmienia wyniku. */
export interface OpticalContext {
  id: string;
  windowId: string;
  vesselName: string;
  title: string;
  summary: string;
  reported: { lat: number; lon: number; source: string };
  stay: { from: number; to: number; sources: string[] };
  vesselLengthM: number;
  scenes: OpticalScene[];
  source: string;
  license: string;
  note: string;
}
