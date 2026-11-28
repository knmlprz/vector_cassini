/**
 * Jedyny punkt, w którym UI czyta wyniki z public/data/.
 * Zamienia format plików (lib/data/contract.ts) na typy aplikacji (lib/types.ts).
 * Wynik naukowy (Cable Risk Score) przychodzi gotowy z pipeline'u: tu niczego się nie przelicza.
 */
import { decodeTrack } from "../track";
import type { Asset, Incident, SarPass, Ship } from "../types";
import { HIGH_SEA_STATE_HS_M, buildSarCatalog, buildTraps, type SarCatalog, type Trap } from "./context";
import { loadSeabed, type Seabed } from "./seabed";
import { parseOptional, validateSarCatalog, validateSeaState, validateTraps } from "./validate";
import {
  SCHEMA_VERSION, type AlertsDeckFile, type ManifestFile, type SarCatalogFile, type ScoringConfigFile, type SeaStateFile,
  type TracksFile, type WireIncident, type WireVessel,
} from "./contract";

export interface Snapshot {
  /** Chwila snapshotu (ms). Wszystkie „teraz” w UI to ta chwila, nigdy zegar przeglądarki. */
  t: number;
  windowStart: number;
  synthetic: boolean;
  config: ScoringConfigFile;
  manifest: ManifestFile | null;
  ships: Ship[];
  shipById: Record<string, Ship>;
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

function shipFrom(v: WireVessel, tracks: TracksFile["vessels"]): Ship {
  const rows = tracks[v.id];
  if (!rows?.length) throw new Error(`tracks/snapshot.json: no track for ${v.id}`);
  return {
    id: v.id, name: v.name, mmsi: v.mmsi, imo: v.imo ?? "—", callsign: v.callsign, flag: v.flag, type: v.ship_type,
    length: v.length_m, beam: v.beam_m, draught: v.draught_m, destination: v.destination ?? "—",
    eta: v.eta_utc ? ms(v.eta_utc) : null, built: v.built, navStatus: v.nav_status,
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

export async function loadSnapshot(base = "/data", opts: LoadOptions = {}): Promise<Snapshot> {
  const strict = opts.strict ?? process.env.NODE_ENV !== "production";
  const [deck, tracks, config, manifest, seabed, trapsRaw, sarRaw, seaRaw] = await Promise.all([
    getJson<AlertsDeckFile>(`${base}/alerts_deck.json`),
    getJson<TracksFile>(`${base}/tracks/snapshot.json`),
    getJson<ScoringConfigFile>(`${base}/scoring_config.json`),
    getJson<ManifestFile>(`${base}/manifest.json`, true),
    loadSeabed(base),
    getOptionalRaw(`${base}/traps.geojson`),
    getOptionalRaw(`${base}/sar_passes.json`),
    getOptionalRaw(`${base}/sea_state.json`),
  ]);
  const traps = parseOptional("traps.geojson", trapsRaw, validateTraps, { strict, missingHint: "run `python3 scripts/fetch_traps.py`" });
  const sar = parseOptional<SarCatalogFile>("sar_passes.json", sarRaw, validateSarCatalog, { strict, missingHint: "run `python3 scripts/sentinel1_search.py`" });
  const sea = parseOptional<SeaStateFile>("sea_state.json", seaRaw, validateSeaState, { strict, missingHint: "run `python3 scripts/fetch_sea_state.py`" });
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
  for (const r of [traps, sar, sea]) if (r.warning) warnings.push(r.warning);
  if (seaState && seaState.assumptions.hs_sar_small_boat_m !== HIGH_SEA_STATE_HS_M)
    warnings.push(`HIGH_SEA_STATE_HS_M = ${HIGH_SEA_STATE_HS_M} m differs from sea_state.json assumptions.hs_sar_small_boat_m = ${seaState.assumptions.hs_sar_small_boat_m} m.`);

  const ships = deck.vessels.map((v) => shipFrom(v, tracks.vessels));
  const unknown = [...new Set(ships.flatMap((s) => s.incidents.flatMap((i) => i.assetIds)))].filter((id) => !seabed.assetById[id]);
  if (unknown.length) warnings.push(`Incidents reference assets missing from assets.json: ${unknown.join(", ")}.`);
  const shipById = Object.fromEntries(ships.map((s) => [s.id, s]));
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
    traps: trapsFile ? buildTraps(trapsFile) : [], sarCatalog: sarFile ? buildSarCatalog(sarFile) : null, seaState,
    manifestT: manifest?.snapshot_utc ? ms(manifest.snapshot_utc) : null,
    manifestSynthetic: manifest?.synthetic === true,
    warnings,
  };
}

/** Czy statek trafia do Triage Deck: wynik ≥ próg alertu z configu albo otwarty / trwający incydent. */
export function isAlert(s: Ship, snap: Snapshot): boolean {
  return s.risk.score >= snap.config.thresholds.alert || s.incidents.some((i) => i.status.startsWith("Open") || i.ongoing);
}
