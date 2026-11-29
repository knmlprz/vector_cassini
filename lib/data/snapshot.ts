/**
 * Jedyny punkt, w którym UI czyta wyniki z public/data/.
 * Zamienia format plików (lib/data/contract.ts) na typy aplikacji (lib/types.ts).
 * Wynik naukowy (Cable Risk Score) przychodzi gotowy z pipeline'u: tu niczego się nie przelicza.
 */
import { decodeTrack } from "../track";
import type { Asset, Incident, OpticalContext, SarPass, ScoredEpisode, Ship, Vessel } from "../types";
import { HIGH_SEA_STATE_HS_M, buildSarCatalog, buildTraps, windowFrom, type SarCatalog, type Trap, type Window } from "./context";
import { loadSeabed, type Seabed } from "./seabed";
import { sarDataFrom, vesselSarFrom, type SarData } from "./sar";
import {
  parseOptional, validateBenchmarkTracks, validateOpticalContext, validateSarCatalog, validateSarDetections, validateSeaState, validateTraps, validateValidationReport,
} from "./validate";
import {
  SCHEMA_VERSION, type AlertsDeckFile, type OpticalContextFile, type BenchmarkTracksFile, type ManifestFile, type SarCatalogFile, type SarDetectionsFile, type ScoringConfigFile,
  type SeaStateFile, type TracksFile, type ValidationReportFile, type WireBenchmarkCard, type WireBenchmarkMeta, type WireIncident,
  type WireScoringDetail, type WireVessel,
} from "./contract";

/** Awaria obiektu w incydencie benchmarku, z czasem i źródłem (tracks/benchmarks.json → meta.*.damaged). */
export interface Failure {
  windowId: string;
  /** Id z rejestru config/assets.json albo null (np. kabel spoza rejestru). */
  assetId: string | null;
  lineId: string | null;
  t: number;
  source: string;
  note: string;
}

export interface Snapshot {
  /** Chwila snapshotu (ms). Wszystkie „teraz” w UI to ta chwila, nigdy zegar przeglądarki. */
  t: number;
  windowStart: number;
  synthetic: boolean;
  config: ScoringConfigFile;
  manifest: ManifestFile | null;
  ships: Vessel[];
  shipById: Record<string, Vessel>;
  incidents: Incident[];
  sarPasses: SarPass[];
  /** Infrastruktura na dnie (cables.geojson + assets.json). */
  seabed: Seabed;
  assets: Asset[];
  assetById: Record<string, Asset>;
  /** Pułapki z traps.geojson (pusta lista, gdy pliku brak). */
  traps: Trap[];
  /** Prawdziwe przeloty Sentinel-1 z katalogu CDSE (sar_passes.json). */
  sarCatalog: SarCatalog | null;
  /** Stan morza z Copernicus Marine (sea_state.json). */
  seaState: SeaStateFile | null;
  /** Chwila snapshotu z manifest.json (ms) albo null, gdy manifestu brak. Nagłówek pokazuje właśnie ją. */
  manifestT: number | null;
  /** manifest.synthetic === true → odznaka SYNTHETIC VESSELS. */
  manifestSynthetic: boolean;
  /** Niespójności wykryte przy wczytaniu (pokazywane w nagłówku). */
  warnings: string[];
  /** Statki benchmarków (trasy odtworzone z raportów). Są w shipById, ale nie w ships: nie trafiają do Triage Deck ani na mapę snapshotu. */
  benchmarks: Vessel[];
  /** Metadane tras odtworzonych (punkty zwrotne ze źródłami), klucz = window_id. */
  benchmarkMeta: Record<string, WireBenchmarkMeta>;
  /** Czasy awarii ze źródłem (benchmarki). */
  failures: Failure[];
  /** Okna z config/windows.json (przez sar_passes.json albo sea_state.json). */
  windows: Window[];
  /** validation_report.json albo null. */
  validation: ValidationReportFile | null;
  /** Kontekst Sentinel-2 po incydencie (optical_context.json), klucz = window_id benchmarku. Nie zmienia wyniku. */
  optical: Record<string, OpticalContext[]>;
  /** Echa Sentinel-1 z chwili snapshotu i karty dark vessel (sar_detections.json); null = plik niewczytany. */
  sar: SarData | null;
}

const ms = (iso: string) => {
  const v = Date.parse(iso);
  if (!Number.isFinite(v)) throw new Error(`invalid time: ${iso}`);
  return v;
};

async function getJson<T>(path: string, optional: true): Promise<T | null>;
async function getJson<T>(path: string, optional?: false): Promise<T>;
async function getJson<T>(path: string, optional = false): Promise<T | null> {
  const r = await fetch(path);
  if (!r.ok) {
    if (optional) return null;
    throw new Error(`${path}: HTTP ${r.status}`);
  }
  return (await r.json()) as T;
}

/** Plik opcjonalny: undefined = brak pliku (HTTP ≠ 2xx), null = nie da się sparsować JSON-a (walidacja go odrzuci). */
async function getOptionalRaw(path: string): Promise<unknown> {
  const r = await fetch(path);
  if (!r.ok) return undefined;
  try {
    return await r.json();
  } catch {
    return null;
  }
}

/** Każde ostrzeżenie trafia do konsoli tylko raz (StrictMode w dev wczytuje snapshot dwa razy). */
const logged = new Set<string>();
function logOnce(w: string) {
  if (logged.has(w)) return;
  logged.add(w);
  console.warn("[snapshot]", w);
}

export interface LoadOptions {
  /** true (dev, testy) = zły kształt pliku kontekstu rzuca wyjątek; false (prod) = warstwa ukryta i ostrzeżenie. */
  strict?: boolean;
}

function incidentFrom(w: WireIncident, shipId: string): Incident {
  return {
    id: w.id, shipId, type: w.type, title: w.title, start: ms(w.start_utc), end: ms(w.end_utc), ongoing: w.ongoing,
    assetIds: w.asset_ids, severity: w.severity, evidence: w.evidence, summary: w.summary, metrics: w.metrics,
    events: w.events.map((e) => ({ t: ms(e.t_utc), kind: e.kind, text: e.text })),
    track: decodeTrack(w.track), trackReconstructed: w.track_reconstructed,
    sar: w.sar.map((h) => ({ t: ms(h.t_utc), sat: h.satellite, lat: h.lat, lon: h.lon, match: h.match, aisLat: h.ais_lat, aisLon: h.ais_lon })),
    status: w.status,
  };
}

function episodesFrom(d: WireScoringDetail | undefined): ScoredEpisode[] {
  return (d?.episodes ?? []).map((e) => ({
    assetId: e.asset_id, start: ms(e.start_utc), end: ms(e.end_utc), distanceKm: e.distance_km, minDistM: e.min_dist_m,
    score: e.score, source: "alerts_deck" as const,
  }));
}

function shipFrom(v: WireVessel, tracks: TracksFile["vessels"], base: string): Vessel {
  const rows = tracks[v.id];
  if (!rows?.length) throw new Error(`tracks/snapshot.json: no track for ${v.id}`);
  return {
    sar: vesselSarFrom(v.sar, base),
    evidenceTier: v.evidence_tier ?? null,
    episodes: episodesFrom(v.scoring_detail),
    featureValues: v.features ?? null,
    density: v.scoring_detail?.density ?? null,
    benchmark: null,
    id: v.id, name: v.name, mmsi: v.mmsi, imo: v.imo ?? "—", callsign: v.callsign, flag: v.flag, type: v.ship_type,
    length: v.length_m, beam: v.beam_m, draught: v.draught_m, destination: v.destination ?? "—",
    eta: v.eta_utc ? ms(v.eta_utc) : null, built: v.built, navStatus: v.nav_status, aisClass: v.ais_class,
    risk: {
      score: v.risk.score,
      dims: { proximity: v.risk.dims.proximity, anchor: v.risk.dims.anchor_reach, behavior: v.risk.dims.behavior, trap: v.risk.dims.trap_distance },
      category: v.risk.category, reasons: v.risk.reasons, features: v.risk.features,
    },
    evidence: v.evidence,
    blindSpots: v.blind_spots,
    incidents: v.incidents.map((i) => incidentFrom(i, v.id)),
    track: decodeTrack(rows),
  };
}

/**
 * Karta benchmarku → Ship. Ślad z tracks/benchmarks.json (albo z incydentu, gdy pliku brak).
 * Epizody na uszkodzonych obiektach, których nie ma w top-N karty, dokładamy z validation_report.json
 * (ten sam zamrożony config, policzone w Pythonie; tu nic się nie przelicza).
 */
function benchmarkFrom(c: WireBenchmarkCard, bt: BenchmarkTracksFile | null, val: ValidationReportFile | null): Vessel | null {
  const rows = bt?.vessels[c.window_id] ?? c.incidents[0]?.track;
  if (!rows?.length) return null;
  const meta = bt?.meta[c.window_id];
  const episodes = episodesFrom(c.scoring_detail);
  const vb = val?.benchmarks.find((b) => b.id === c.window_id);
  for (const d of vb?.damaged_assets ?? []) {
    if (d.episode_score == null || !d.episode_start_utc || !d.episode_end_utc) continue;
    const start = ms(d.episode_start_utc);
    if (episodes.some((e) => e.assetId === d.asset && Math.abs(e.start - start) < 60_000)) continue;
    episodes.push({ assetId: d.asset, start, end: ms(d.episode_end_utc), distanceKm: null, minDistM: null, score: d.episode_score, source: "validation_report" });
  }
  episodes.sort((a, b) => b.score - a.score);
  return {
    id: c.id, name: c.name, mmsi: c.mmsi, imo: c.imo ?? "—", callsign: "—", flag: c.flag, type: c.ship_type,
    length: c.length_m, beam: 0, draught: 0, destination: "—", eta: null, built: null, navStatus: "—",
    risk: {
      score: c.risk.score,
      dims: { proximity: c.risk.dims.proximity, anchor: c.risk.dims.anchor_reach, behavior: c.risk.dims.behavior, trap: c.risk.dims.trap_distance },
      category: c.risk.category, reasons: c.risk.reasons, features: c.risk.features,
    },
    evidence: c.evidence, blindSpots: [],
    incidents: c.incidents.map((i) => incidentFrom(i, c.id)),
    track: decodeTrack(rows),
    evidenceTier: c.evidence_tier ?? null,
    sar: null,
    episodes,
    featureValues: c.features ?? null,
    density: c.scoring_detail?.density ?? "reconstructed",
    benchmark: { windowId: c.window_id, reconstructed: c.reconstructed, sources: [...new Set([...(c.sources ?? []), ...(meta?.sources ?? [])])] },
  };
}

/** optical_context.json → OpticalContext pogrupowane po oknie benchmarku; ścieżki wycinków z bazą danych. */
function opticalFrom(f: OpticalContextFile | null, base: string): Record<string, OpticalContext[]> {
  const out: Record<string, OpticalContext[]> = {};
  for (const it of f?.items ?? []) {
    (out[it.window_id] ??= []).push({
      id: it.id, windowId: it.window_id, vesselName: it.vessel_name, title: it.title, summary: it.summary,
      reported: it.reported_position,
      stay: { from: ms(it.reported_stay.from_utc), to: ms(it.reported_stay.to_utc), sources: it.reported_stay.sources },
      vesselLengthM: it.vessel_length_m,
      scenes: it.scenes.map((s) => ({
        itemId: s.item_id, t: ms(s.datetime_utc), status: s.status, sunElevationDeg: s.sun_elevation_deg, cloudPct: s.catalogue_cloud_cover_pct,
        clearWater: s.clear_water_fraction_1km ?? null,
        target: s.detection
          ? { lat: s.detection.lat, lon: s.detection.lon, distM: s.detection.distance_from_reported_anchorage_m, lengthM: s.detection.length_m ?? null, widthM: s.detection.width_m ?? null }
          : null,
        chipZoom: s.chip_zoom ? `${base}/${s.chip_zoom}` : null,
        chipContext: s.chip_context ? `${base}/${s.chip_context}` : null,
      })),
      source: f!.source, license: f!.license, note: f!.note,
    });
  }
  return out;
}

export async function loadSnapshot(base = "/data", opts: LoadOptions = {}): Promise<Snapshot> {
  const strict = opts.strict ?? process.env.NODE_ENV !== "production";
  const [deck, tracks, config, manifest, seabed, trapsRaw, sarRaw, seaRaw, benchRaw, valRaw, optRaw, detRaw] = await Promise.all([
    getJson<AlertsDeckFile>(`${base}/alerts_deck.json`),
    getJson<TracksFile>(`${base}/tracks/snapshot.json`),
    getJson<ScoringConfigFile>(`${base}/scoring_config.json`),
    getJson<ManifestFile>(`${base}/manifest.json`, true),
    loadSeabed(base),
    getOptionalRaw(`${base}/traps.geojson`),
    getOptionalRaw(`${base}/sar_passes.json`),
    getOptionalRaw(`${base}/sea_state.json`),
    getOptionalRaw(`${base}/tracks/benchmarks.json`),
    getOptionalRaw(`${base}/validation_report.json`),
    getOptionalRaw(`${base}/optical_context.json`),
    getOptionalRaw(`${base}/sar_detections.json`),
  ]);
  const traps = parseOptional("traps.geojson", trapsRaw, validateTraps, { strict, missingHint: "run `python3 scripts/fetch_traps.py`" });
  const sar = parseOptional<SarCatalogFile>("sar_passes.json", sarRaw, validateSarCatalog, { strict, missingHint: "run `python3 scripts/sentinel1_search.py`" });
  const sea = parseOptional<SeaStateFile>("sea_state.json", seaRaw, validateSeaState, { strict, missingHint: "run `python3 scripts/fetch_sea_state.py`" });
  const bench = parseOptional<BenchmarkTracksFile>("tracks/benchmarks.json", benchRaw, validateBenchmarkTracks, {
    strict, missingHint: "run `python3 scripts/benchmarks/build_tracks.py`",
  });
  const val = parseOptional<ValidationReportFile>("validation_report.json", valRaw, validateValidationReport, {
    strict, missingHint: "run `python3 scripts/validation/run_validation.py`",
  });
  const trapsFile = traps.data;
  const sarFile = sar.data;
  const seaState = sea.data;
  for (const [name, f] of [["alerts_deck.json", deck], ["tracks/snapshot.json", tracks]] as const)
    if (f.schema_version !== SCHEMA_VERSION)
      throw new Error(`${name}: schema_version ${f.schema_version}, aplikacja oczekuje ${SCHEMA_VERSION}`);

  const warnings: string[] = [];
  if (tracks.snapshot_utc !== deck.snapshot_utc) warnings.push("Tracks and alert cards come from different snapshots.");
  if (deck.scoring_config_version !== config.version)
    warnings.push(`Scores were computed with config ${deck.scoring_config_version}, but scoring_config.json is version ${config.version}.`);
  if (!manifest) warnings.push("manifest.json missing: run `npm run data:manifest`.");
  else if (manifest.snapshot_utc !== deck.snapshot_utc) warnings.push("manifest.json is out of date relative to alerts_deck.json.");
  const opt = parseOptional<OpticalContextFile>("optical_context.json", optRaw, validateOpticalContext, {
    strict, missingHint: "run `python3 -P scripts/sentinel2/find_yi_peng_3.py`",
  });
  const det = parseOptional<SarDetectionsFile>("sar_detections.json", detRaw, validateSarDetections, {
    strict, missingHint: "run `python3 -P scripts/sar/match_ais.py`",
  });
  for (const r of [traps, sar, sea, bench, val, opt, det]) if (r.warning) warnings.push(r.warning);
  if (seaState && seaState.assumptions.hs_sar_small_boat_m !== HIGH_SEA_STATE_HS_M)
    warnings.push(`HIGH_SEA_STATE_HS_M = ${HIGH_SEA_STATE_HS_M} m differs from sea_state.json assumptions.hs_sar_small_boat_m = ${seaState.assumptions.hs_sar_small_boat_m} m.`);

  const ships = deck.vessels.map((v) => shipFrom(v, tracks.vessels, base));
  const unknown = [...new Set(ships.flatMap((s) => s.incidents.flatMap((i) => i.assetIds)))].filter((id) => !seabed.assetById[id]);
  if (unknown.length) warnings.push(`Incidents reference assets missing from assets.json: ${unknown.join(", ")}.`);
  const benchmarks = (deck.benchmark_cards ?? []).map((c) => benchmarkFrom(c, bench.data, val.data)).filter((b): b is Vessel => !!b);
  const shipById = Object.fromEntries([...ships, ...benchmarks].map((s) => [s.id, s]));
  const benchmarkMeta = bench.data?.meta ?? {};
  const failures: Failure[] = Object.entries(benchmarkMeta).flatMap(([windowId, m]) =>
    m.damaged.map((d) => ({ windowId, assetId: d.asset_id, lineId: d.line_id, t: ms(d.failure_utc), source: d.failure_source, note: d.note })),
  );
  const sarFileWindows = sarFile ? buildSarCatalog(sarFile) : null;
  const sarPasses: SarPass[] = deck.sar_passes.map((p) => ({
    id: p.id, t: ms(p.t_utc), sat: p.satellite, synthetic: p.synthetic ?? deck.synthetic,
    poly: p.footprint.map(([lon, lat]) => [lat, lon] as [number, number]),
    detections: p.detections.map((d) => ({ shipId: d.vessel_id, lat: d.lat, lon: d.lon, match: d.match, aisLat: d.ais_lat, aisLon: d.ais_lon })),
  }));
  for (const w of warnings) logOnce(w);
  return {
    t: ms(deck.snapshot_utc), windowStart: ms(deck.window_start_utc), synthetic: deck.synthetic,
    config, manifest, ships, shipById, incidents: ships.flatMap((s) => s.incidents), sarPasses,
    seabed, assets: seabed.assets, assetById: seabed.assetById,
    traps: trapsFile ? buildTraps(trapsFile) : [], sarCatalog: sarFileWindows, seaState,
    manifestT: manifest?.snapshot_utc ? ms(manifest.snapshot_utc) : null,
    manifestSynthetic: manifest?.synthetic === true,
    warnings,
    benchmarks, benchmarkMeta, failures,
    windows: sarFileWindows?.windows ?? seaState?.windows.map(windowFrom) ?? [],
    validation: val.data,
    optical: opticalFrom(opt.data, base),
    sar: det.data ? sarDataFrom(det.data, deck.sar_dark_cards, base) : null,
  };
}

/** Dane ekranu /limitations: bez śladów i kart (kilka małych plików zamiast całego snapshotu). */
export interface LimitationsData {
  manifest: ManifestFile | null;
  config: ScoringConfigFile;
  validation: ValidationReportFile | null;
  benchmarkMeta: Record<string, WireBenchmarkMeta>;
}

export async function loadLimitations(base = "/data"): Promise<LimitationsData> {
  const [manifest, config, valRaw, benchRaw] = await Promise.all([
    getJson<ManifestFile>(`${base}/manifest.json`, true),
    getJson<ScoringConfigFile>(`${base}/scoring_config.json`),
    getOptionalRaw(`${base}/validation_report.json`),
    getOptionalRaw(`${base}/tracks/benchmarks.json`),
  ]);
  const opts = { strict: false, missingHint: "" };
  return {
    manifest, config,
    validation: parseOptional("validation_report.json", valRaw, validateValidationReport, opts).data,
    benchmarkMeta: parseOptional("tracks/benchmarks.json", benchRaw, validateBenchmarkTracks, opts).data?.meta ?? {},
  };
}

/** Czy statek trafia do Triage Deck: wynik ≥ próg alertu z configu albo otwarty / trwający incydent. */
export function isAlert(s: Ship, snap: Snapshot): boolean {
  return s.risk.score >= snap.config.thresholds.alert || s.incidents.some((i) => i.status.startsWith("Open") || i.ongoing);
}
