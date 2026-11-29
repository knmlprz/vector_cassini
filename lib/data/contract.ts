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
  /** Benchmarki (Eagle S, Yi Peng 3, NewNew Polar Bear) policzone tym samym zamrożonym configiem. */
  benchmark_cards?: WireBenchmarkCard[];
  /** Echa Sentinel-1 bez AIS przy obiekcie (scripts/sar/match_ais.py); zawsze do weryfikacji. */
  sar_dark_cards?: WireDarkCard[];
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
  /** Klasa transpondera AIS (większość raportów pozycji); brak = plik sprzed v1.1 (tylko klasa A). */
  ais_class?: "A" | "B";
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
  // ── pola dodane przez scripts/scoring/run_scoring.py i scripts/sar/ (opcjonalne: mock ich nie ma) ──
  /** Poziom dowodu z dopasowania SAR↔AIS; nigdy nie zmienia wyniku. */
  evidence_tier?: WireEvidenceTier;
  /** Wartości cech kotwicy dla epizodu z najwyższym wynikiem (null = nie policzono, powód w null_reason). */
  features?: Partial<Record<FeatureId, WireFeatureValue>>;
  /** Jednozdaniowe uzasadnienie wyniku (to samo co risk.reasons sklejone). */
  explanation?: string | null;
  /** Obiekt epizodu z najwyższym wynikiem. */
  asset_id?: string | null;
  scoring_detail?: WireScoringDetail;
  /** Dopasowanie echa Sentinel-1 (tylko statki z evidence_tier ≠ ais_only). */
  sar?: WireVesselSar;
}

export type WireEvidenceTier = "ais_only" | "sar_confirmed" | "dark_vessel" | "position_integrity_anomaly";
export type WireDensity = "dense" | "sparse" | "reconstructed";

export interface WireFeatureValue {
  value: number | null;
  desirability?: number | null;
  /** Np. „no_baseline”, „sparse_ais”, „reconstructed_track”, „no_episode”. */
  null_reason: string | null;
  basis?: FeatureBasis;
}

/** Epizod = ciągły pobyt w buforze obiektu (scoring_config.episode.buffer_m), wynik liczony w Pythonie. */
export interface WireEpisode {
  /** Id obiektu z rejestru albo id linii z cables.geojson. */
  asset_id: string;
  start_utc: string;
  end_utc: string;
  distance_km: number;
  min_dist_m: number;
  score: number;
}

export interface WireScoringDetail {
  /** Najwyżej punktowane epizody (do scoring_config.output.max_episodes), malejąco po wyniku. */
  episodes?: WireEpisode[];
  n_episodes?: number;
  density?: WireDensity;
  median_interval_s?: number | null;
}

/** Karta benchmarku (trasa odtworzona z raportów) w alerts_deck.json → benchmark_cards. */
export interface WireBenchmarkCard {
  id: string;
  benchmark: true;
  reconstructed: boolean;
  window_id: string;
  name: string;
  mmsi: string;
  imo: string | null;
  flag: string;
  ship_type: WireShipType;
  length_m: number;
  score: number;
  risk: WireVessel["risk"];
  evidence: WireEvidence;
  evidence_tier?: WireEvidenceTier;
  features?: Partial<Record<FeatureId, WireFeatureValue>>;
  explanation?: string | null;
  asset_id?: string | null;
  scoring_detail?: WireScoringDetail;
  incidents: WireIncident[];
  sources?: string[];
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
  /** true = przelot wymyślony na potrzeby scenariusza (mock); prawdziwe przeloty są w sar_passes.json. */
  synthetic?: boolean;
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
  /** Które typy z traps.geojson zerują wynik i jak skalować odległość od nich (wymiar trap_distance). */
  traps: {
    /** Pozycja w środku = legalny powolny ruch: wynik 0, kategoria „pułapka”. */
    zeroing_types: TrapType[];
    /** Tylko kontekst w uzasadnieniu (tory, TSS): nie zerują i nie wpływają na wymiar. */
    context_types: TrapType[];
    /** trap_distance = min(1, odległość do najbliższej pułapki zerującej / distance_scale_km). */
    distance_scale_km: number;
  };
  thresholds: { alert: number; high: number };
  /** Epizod = ciągły pobyt w buforze obiektu; tryb śledczy używa tego samego bufora i tej samej maks. przerwy. */
  episode?: { buffer_m: number; max_gap_s: number; min_points: number };
  /** v1.1: all_null_score_cap = "below_high" → bez żadnej policzonej cechy zachowania wynik ≤ high − 10^-decimals. */
  behavior?: { all_null_value?: number; all_null_score_cap?: string };
  /** Liczba miejsc po przecinku wyniku w plikach (sufit = jedna jednostka wyjścia poniżej progu high). */
  output?: { decimals?: number };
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

// ── traps.geojson (generuje scripts/fetch_traps.py) ──────────────
export type TrapType = "anchorage" | "wind_farm" | "platform" | "port_approach" | "tss" | "fairway";

export interface TrapProps {
  id: string;
  trap_type: TrapType;
  subtype: string | null;
  name: string | null;
  source: string;
  source_id: string | null;
  quality: string;
  license: string;
  buffered: boolean;
  area_km2: number;
  status_raw?: string | null;
}

export type TrapGeometry =
  | { type: "Polygon"; coordinates: [number, number][][] }
  | { type: "MultiPolygon"; coordinates: [number, number][][][] };

export interface TrapsFile {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: TrapProps; geometry: TrapGeometry }[];
}

// ── sar_passes.json (generuje scripts/sentinel1_search.py) ───────
/** Okno czasowo-obszarowe z config/windows.json (benchmark albo dzień demo). */
export interface WireWindow {
  id: string;
  kind: "benchmark" | "demo";
  label: string;
  event_utc: string | null;
  start_utc: string;
  end_utc: string;
  /** [lon_min, lat_min, lon_max, lat_max] */
  aoi: [number, number, number, number];
}

export interface WireCatalogPass {
  id: string;
  name: string;
  start_utc: string;
  end_utc: string;
  platform: string;
  orbit_direction: string;
  relative_orbit: number;
  polarisation: string;
  /** Jaka część AOI okna leży w scenie (0–1). */
  aoi_cover_fraction: number;
  online: boolean;
  size_mb: number;
  footprint: { type: "Polygon"; coordinates: [number, number][][] } | { type: "MultiPolygon"; coordinates: [number, number][][][] };
  /** Brak w oknach demo (nie mają event_utc). */
  hours_from_event?: number | null;
}

export interface SarCatalogFile {
  /** Uwaga: zapisywany z przesunięciem „+00:00”, nie „Z”. */
  generated_utc: string;
  source: string;
  license: string;
  windows: (WireWindow & { n_scenes: number; passes: WireCatalogPass[] })[];
}

// ── sea_state.json (generuje scripts/fetch_sea_state.py) ─────────
export interface SeaStateFile {
  generated_utc: string;
  source: string;
  license: string;
  note: string;
  assumptions: { hs_sar_small_boat_m: number; grid_step_deg: number };
  windows: (WireWindow & {
    dataset: string;
    variable: string;
    n_hours: number;
    hours_hs_p90_above_sar_threshold: number;
    /** Szereg godzinowy dla AOI: średnia, 90. percentyl i maksimum Hs (m). */
    series: { t: string; hs_mean: number | null; hs_p90: number | null; hs_max: number | null }[];
    /** Siatka Hs w jednej chwili (czas zdarzenia albo snapshotu); null = ląd. */
    grid: { time_utc: string; lat: number[]; lon: number[]; hs: (number | null)[][] };
  })[];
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

// ── tracks/benchmarks.json (generuje scripts/benchmarks/build_tracks.py) ──
export interface WireBenchmarkWaypoint {
  t: string;
  lat: number;
  lon: number;
  uncertainty_m: number;
  source: string;
  sources?: string[];
  note: string;
}

export interface WireBenchmarkMeta {
  name: string;
  imo: string | null;
  mmsi: string | null;
  flag: string;
  ship_type: WireShipType;
  length_m: number;
  window_id: string;
  reconstructed: boolean;
  waypoints: WireBenchmarkWaypoint[];
  /** Obiekty uszkodzone w incydencie: czas awarii ze źródłem. */
  damaged: { asset_id: string | null; line_id: string | null; failure_utc: string; failure_source: string; note: string }[];
  todo_verify?: string[];
  sources?: string[];
}

export interface BenchmarkTracksFile {
  schema_version: number;
  reconstructed: boolean;
  note: string;
  columns: string[];
  /** Klucz = window_id benchmarku. */
  vessels: Record<string, TrackRow[]>;
  meta: Record<string, WireBenchmarkMeta>;
}

// ── validation_report.json (generuje scripts/validation/run_validation.py) ──
export interface ValidationReportFile {
  schema_version: number;
  generated_utc: string;
  frozen_config: { version: string; commit: string | null; alert: number; high: number };
  summary: { benchmarks: string; false_alerts: string };
  snapshot?: { source: string; hours: number; vessels: number; episodes: number };
  false_alert_rate?: { n_alert_episodes: number; n_episodes: number; vessels_with_alert?: number; hours: number };
  benchmarks: {
    id: string;
    name: string;
    reconstructed: boolean;
    pass: boolean;
    max_episode: { asset: string; score: number } | null;
    damaged_assets: {
      asset: string;
      failure_utc: string;
      episode_score?: number;
      episode_start_utc?: string;
      episode_end_utc?: string;
      closest_approach_utc?: string;
      note?: string;
    }[];
  }[];
  concerns?: string[];
}

// ── sar_detections.json i pola SAR w alerts_deck.json (generuje scripts/sar/match_ais.py) ──

/** Wycinek obrazu radarowego (public/data/sar_chips/…), geometria radaru: północ nie jest u góry. */
export interface WireSarChip {
  /** Ścieżka względem public/data/. */
  path: string;
  size_px: number;
  pixel_m: number;
  /** [x, y] w pikselach wycinka. */
  echo_px: [number, number];
  /** Pozycja AIS w chwili zdjęcia, [x, y]; null = brak (echo bez AIS) albo poza kadrem nie liczona. */
  ais_px: [number, number] | null;
  /** Kierunek północy w kadrze, stopnie zgodnie z ruchem wskazówek od góry. */
  north_deg: number;
}

export interface WireSarAisAt {
  lat: number;
  lon: number;
  /** Odstęp od najbliższego raportu AIS użytego do interpolacji. */
  dt_to_report_s: number;
}

export interface WireVesselSar {
  evidence_tier: WireEvidenceTier;
  det_id: string;
  offset_m: number;
  review_required: boolean;
  scene_id: string;
  t_utc: string;
  platform?: string | null;
  echo?: { lat: number; lon: number; length_m_rough: number; peak_db: number };
  ais_at_acquisition?: WireSarAisAt | null;
  chip?: WireSarChip | null;
}

export interface WireDarkCard {
  id: string;
  evidence_tier: "dark_vessel";
  scene_id: string;
  t_utc: string;
  det_id: string;
  lat: number;
  lon: number;
  /** Id obiektu z rejestru albo id linii z cables.geojson. */
  asset_id: string;
  asset_distance_m: number;
  length_m_rough: number;
  peak_db: number;
  /** Odległość do najbliższej pozycji AIS w chwili zdjęcia (null = brak pozycji AIS w scenie). */
  nearest_ais_m: number | null;
  note: string;
  /** snapshot = AIS snapshotu, recording = ciągłe nagranie poza snapshotem (inna chwila). */
  ais_source: "snapshot" | "recording" | "none";
  chip: WireSarChip | null;
}

export type WireSarResult =
  | "matched"
  | "position_integrity_candidate"
  | "unmatched"
  | "unmatched_near_asset"
  | "unmatched_no_ais"
  | "unmatched_ais_ambiguous"
  | "unmatched_low_reception";

export interface WireSarDetection {
  id: string;
  lat: number;
  lon: number;
  peak_db: number;
  length_m_rough: number;
  result: WireSarResult;
  /** Statek dopasowany albo (dla unmatched_ais_ambiguous) statek, który mógł dać to echo. */
  vessel_id: string | null;
  offset_m: number | null;
  nearest_asset: { asset_id: string; distance_m: number } | null;
  ais_at_acquisition?: WireSarAisAt;
}

export type WireSarCoverage = "recorded_ais" | "recorded_ais_outside_snapshot" | "no_reception_in_subset" | "none";

export interface WireSarScene {
  id: string;
  item_id: string;
  window_id: string;
  kind: "benchmark" | "demo";
  t_utc: string;
  platform: string | null;
  footprint: { type: "Polygon" | "MultiPolygon"; coordinates: unknown };
  subset_bbox: [number, number, number, number];
  pixel_m: number;
  valid_fraction: number;
  ais_coverage: WireSarCoverage;
  /** adequate / partial (AIS wyjaśnia < min_explained_fraction ech) / none. */
  ais_reception?: "adequate" | "partial" | "none";
  ais_reception_note?: string | null;
  ais_explained_fraction?: number | null;
  primary_scene_id?: string | null;
  counts: Record<string, number>;
  detections: WireSarDetection[];
}

export interface SarDetectionsFile {
  schema_version: number;
  generated_utc: string;
  source: string;
  license: string;
  method: string;
  match_config: Record<string, unknown>;
  evidence_tiers: Record<string, number>;
  dark_vessel_cards: WireDarkCard[];
  scenes: WireSarScene[];
}

// ── optical_context.json (generuje scripts/sentinel2/find_yi_peng_3.py) ──
// Kontekst po incydencie z Copernicus Sentinel-2: gdzie według źródeł stał statek i co widać na zdjęciach.
// Nie identyfikuje statku i nie zmienia Cable Risk Score.

export type WireOpticalSceneStatus = "measured" | "position_only" | "cloud_over_anchorage" | "cloudy_in_catalogue" | "no_data_at_anchorage" | "no_target";

export interface WireOpticalScene {
  item_id: string;
  datetime_utc: string;
  catalogue_cloud_cover_pct: number;
  catalogue_nodata_pct: number;
  sun_elevation_deg: number;
  status: WireOpticalSceneStatus;
  /** Udział czystej wody (SCL = 6) w promieniu 1 km; brak, gdy wycinka nie czytano. */
  clear_water_fraction_1km?: number;
  /** measured: pełny pomiar; position_only: tylko pozycja; inaczej null albo brak. */
  detection?: {
    lat: number;
    lon: number;
    distance_from_reported_anchorage_m: number;
    length_m?: number;
    width_m?: number;
    axis_azimuth_deg?: number;
  } | null;
  /** Ścieżki względem public/data/. */
  chip_zoom?: string;
  chip_context?: string;
}

export interface WireOpticalItem {
  id: string;
  /** Okno benchmarku z config/windows.json. */
  window_id: string;
  vessel_name: string;
  kind: "post_incident_location";
  title: string;
  reported_position: { lat: number; lon: number; source: string };
  reported_stay: { from_utc: string; to_utc: string; sources: string[] };
  vessel_length_m: number;
  search_window_utc: [string, string];
  summary: string;
  scenes: WireOpticalScene[];
}

export interface OpticalContextFile {
  schema_version: number;
  generated_utc: string;
  script: string;
  source: string;
  license: string;
  method: string;
  note: string;
  items: WireOpticalItem[];
}
