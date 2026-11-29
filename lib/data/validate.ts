/**
 * Walidacja w czasie działania plików kontekstu (traps.geojson, sar_passes.json, sar_detections.json, sea_state.json).
 *
 * Typy z lib/data/contract.ts znikają po kompilacji, więc plik o złym kształcie wywróciłby UI
 * w przypadkowym miejscu. Tu sprawdzamy KAŻDY rekord przy wczytaniu:
 *   dev  (strict)  → wyjątek z dokładną ścieżką pola (głośno, od razu widać, co poprawić w skrypcie),
 *   prod (lenient) → warstwa ukryta, jedno ostrzeżenie w konsoli i w nagłówku.
 * Bez zależności od przeglądarki i Node.
 */
import type {
  BenchmarkTracksFile, OpticalContextFile, SarCatalogFile, SarDetectionsFile, SeaStateFile, TrapsFile, TrapType, ValidationReportFile,
  WireOpticalSceneStatus, WireSarResult,
} from "./contract";

export class ContractError extends Error {
  constructor(
    readonly file: string,
    readonly path: string,
    readonly problem: string,
  ) {
    super(`${file}: ${path}: ${problem}`);
    this.name = "ContractError";
  }
}

type Check = (cond: boolean, path: string, problem: string) => asserts cond;

function checker(file: string): Check {
  return (cond, path, problem) => {
    if (!cond) throw new ContractError(file, path, problem);
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStrOrNull = (v: unknown) => v === null || isStr(v);
const isNumOrNull = (v: unknown) => v === null || isNum(v);
/**
 * ISO 8601 UTC. W plikach występują trzy warianty: „…:00Z”, godziny bez sekund („2026-11-28T12:00Z”, sea_state.json)
 * i przesunięcie „+00:00” zamiast „Z” (generated_utc w sar_passes.json i sea_state.json).
 */
const isIsoUtc = (v: unknown) =>
  isStr(v) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|\+00:00)$/.test(v) &&
  Number.isFinite(Date.parse(v.replace(/T(\d\d:\d\d)Z$/, "T$1:00Z")));

const TRAP_TYPES: readonly TrapType[] = ["anchorage", "wind_farm", "platform", "port_approach", "tss", "fairway"];

function checkRing(c: Check, ring: unknown, path: string) {
  c(Array.isArray(ring) && ring.length >= 4, path, "ring needs at least 4 positions");
  for (let i = 0; i < ring.length; i++) {
    const pt = ring[i];
    c(Array.isArray(pt) && pt.length >= 2 && isNum(pt[0]) && isNum(pt[1]), `${path}[${i}]`, "position must be [lon, lat]");
    c(pt[0] >= -180 && pt[0] <= 180 && pt[1] >= -90 && pt[1] <= 90, `${path}[${i}]`, "position out of WGS84 range");
  }
}

function checkPolygonal(c: Check, g: unknown, path: string) {
  c(isObj(g), path, "geometry must be an object");
  if (g.type === "Polygon") {
    c(Array.isArray(g.coordinates) && g.coordinates.length > 0, `${path}.coordinates`, "Polygon needs rings");
    g.coordinates.forEach((r, i) => checkRing(c, r, `${path}.coordinates[${i}]`));
  } else if (g.type === "MultiPolygon") {
    c(Array.isArray(g.coordinates) && g.coordinates.length > 0, `${path}.coordinates`, "MultiPolygon needs polygons");
    g.coordinates.forEach((poly, i) => {
      c(Array.isArray(poly) && poly.length > 0, `${path}.coordinates[${i}]`, "polygon needs rings");
      poly.forEach((r, j) => checkRing(c, r, `${path}.coordinates[${i}][${j}]`));
    });
  } else c(false, `${path}.type`, `expected Polygon or MultiPolygon, got ${JSON.stringify(g.type)}`);
}

function checkWindow(c: Check, w: Record<string, unknown>, path: string) {
  c(isStr(w.id) && w.id.length > 0, `${path}.id`, "missing window id");
  c(w.kind === "benchmark" || w.kind === "demo", `${path}.kind`, "expected benchmark | demo");
  c(isStr(w.label), `${path}.label`, "missing label");
  c(w.event_utc === null || isIsoUtc(w.event_utc), `${path}.event_utc`, "expected ISO UTC or null");
  c(isIsoUtc(w.start_utc), `${path}.start_utc`, "expected ISO UTC");
  c(isIsoUtc(w.end_utc), `${path}.end_utc`, "expected ISO UTC");
  c(Array.isArray(w.aoi) && w.aoi.length === 4 && w.aoi.every(isNum), `${path}.aoi`, "expected [lon_min, lat_min, lon_max, lat_max]");
  const [a, b, cc, d] = w.aoi as number[];
  c(a < cc && b < d, `${path}.aoi`, "min must be below max");
}

export function validateTraps(raw: unknown): TrapsFile {
  const c: Check = checker("traps.geojson");
  c(isObj(raw) && raw.type === "FeatureCollection", "$", "expected a GeoJSON FeatureCollection");
  c(Array.isArray(raw.features), "$.features", "expected an array");
  raw.features.forEach((f: unknown, i: number) => {
    const at = `features[${i}]`;
    c(isObj(f) && isObj(f.properties), `${at}.properties`, "missing properties");
    const p = f.properties;
    c(isStr(p.id) && p.id.length > 0, `${at}.properties.id`, "missing id");
    c(TRAP_TYPES.includes(p.trap_type as TrapType), `${at}.properties.trap_type`, `unknown trap_type ${JSON.stringify(p.trap_type)}`);
    c(isStrOrNull(p.subtype), `${at}.properties.subtype`, "expected string or null");
    c(isStrOrNull(p.name), `${at}.properties.name`, "expected string or null");
    c(isStr(p.source) && p.source.length > 0, `${at}.properties.source`, "missing source");
    c(isStrOrNull(p.source_id), `${at}.properties.source_id`, "expected string or null");
    c(isStr(p.quality), `${at}.properties.quality`, "missing quality");
    c(isStr(p.license), `${at}.properties.license`, "missing license");
    c(typeof p.buffered === "boolean", `${at}.properties.buffered`, "expected boolean");
    c(isNum(p.area_km2), `${at}.properties.area_km2`, "expected number");
    c(p.status_raw === undefined || isStrOrNull(p.status_raw), `${at}.properties.status_raw`, "expected string or null");
    checkPolygonal(c, f.geometry, `${at}.geometry`);
  });
  return raw as unknown as TrapsFile;
}

export function validateSarCatalog(raw: unknown): SarCatalogFile {
  const c: Check = checker("sar_passes.json");
  c(isObj(raw), "$", "expected an object");
  c(isIsoUtc(raw.generated_utc), "$.generated_utc", "expected ISO UTC");
  c(isStr(raw.source), "$.source", "missing source");
  c(isStr(raw.license), "$.license", "missing license");
  c(Array.isArray(raw.windows), "$.windows", "expected an array");
  raw.windows.forEach((w: unknown, i: number) => {
    const at = `windows[${i}]`;
    c(isObj(w), at, "expected an object");
    checkWindow(c, w, at);
    c(isNum(w.n_scenes), `${at}.n_scenes`, "expected number");
    c(Array.isArray(w.passes), `${at}.passes`, "expected an array");
    w.passes.forEach((p: unknown, j: number) => {
      const pa = `${at}.passes[${j}]`;
      c(isObj(p), pa, "expected an object");
      c(isStr(p.id) && p.id.length > 0, `${pa}.id`, "missing id");
      c(isStr(p.name), `${pa}.name`, "missing name");
      c(isIsoUtc(p.start_utc), `${pa}.start_utc`, "expected ISO UTC");
      c(isIsoUtc(p.end_utc), `${pa}.end_utc`, "expected ISO UTC");
      c(isStr(p.platform) && /^SENTINEL-1[A-Z]$/i.test(p.platform), `${pa}.platform`, `expected SENTINEL-1x, got ${JSON.stringify(p.platform)}`);
      c(p.orbit_direction === "ASCENDING" || p.orbit_direction === "DESCENDING", `${pa}.orbit_direction`, "expected ASCENDING | DESCENDING");
      c(isNum(p.relative_orbit), `${pa}.relative_orbit`, "expected number");
      c(isStr(p.polarisation), `${pa}.polarisation`, "missing polarisation");
      c(isNum(p.aoi_cover_fraction) && p.aoi_cover_fraction >= 0 && p.aoi_cover_fraction <= 1, `${pa}.aoi_cover_fraction`, "expected 0–1");
      c(typeof p.online === "boolean", `${pa}.online`, "expected boolean");
      c(isNum(p.size_mb), `${pa}.size_mb`, "expected number");
      c(p.hours_from_event === undefined || isNumOrNull(p.hours_from_event), `${pa}.hours_from_event`, "expected number, null or absent");
      checkPolygonal(c, p.footprint, `${pa}.footprint`);
    });
  });
  return raw as unknown as SarCatalogFile;
}

export function validateSeaState(raw: unknown): SeaStateFile {
  const c: Check = checker("sea_state.json");
  c(isObj(raw), "$", "expected an object");
  c(isIsoUtc(raw.generated_utc), "$.generated_utc", "expected ISO UTC");
  c(isStr(raw.source), "$.source", "missing source");
  c(isStr(raw.license), "$.license", "missing license");
  c(isStr(raw.note), "$.note", "missing note");
  c(isObj(raw.assumptions), "$.assumptions", "expected an object");
  c(isNum(raw.assumptions.hs_sar_small_boat_m), "$.assumptions.hs_sar_small_boat_m", "expected number");
  c(isNum(raw.assumptions.grid_step_deg), "$.assumptions.grid_step_deg", "expected number");
  c(Array.isArray(raw.windows), "$.windows", "expected an array");
  raw.windows.forEach((w: unknown, i: number) => {
    const at = `windows[${i}]`;
    c(isObj(w), at, "expected an object");
    checkWindow(c, w, at);
    c(isStr(w.dataset), `${at}.dataset`, "missing dataset");
    c(isStr(w.variable), `${at}.variable`, "missing variable");
    c(isNum(w.n_hours), `${at}.n_hours`, "expected number");
    c(isNum(w.hours_hs_p90_above_sar_threshold), `${at}.hours_hs_p90_above_sar_threshold`, "expected number");
    c(Array.isArray(w.series), `${at}.series`, "expected an array");
    w.series.forEach((r: unknown, j: number) => {
      const ra = `${at}.series[${j}]`;
      c(isObj(r) && isIsoUtc(r.t), `${ra}.t`, "expected ISO UTC");
      for (const k of ["hs_mean", "hs_p90", "hs_max"] as const) c(isNumOrNull(r[k]), `${ra}.${k}`, "expected number or null");
    });
    const g = w.grid;
    c(isObj(g), `${at}.grid`, "expected an object");
    c(isIsoUtc(g.time_utc), `${at}.grid.time_utc`, "expected ISO UTC");
    c(Array.isArray(g.lat) && g.lat.every(isNum), `${at}.grid.lat`, "expected number[]");
    c(Array.isArray(g.lon) && g.lon.every(isNum), `${at}.grid.lon`, "expected number[]");
    c(Array.isArray(g.hs) && g.hs.length === g.lat.length, `${at}.grid.hs`, `expected ${g.lat.length} rows (one per lat)`);
    g.hs.forEach((row: unknown, j: number) => {
      c(Array.isArray(row) && row.length === (g.lon as number[]).length, `${at}.grid.hs[${j}]`, "row length must equal lon length");
      c(row.every(isNumOrNull), `${at}.grid.hs[${j}]`, "expected (number | null)[]");
    });
  });
  return raw as unknown as SeaStateFile;
}

/** tracks/benchmarks.json: trasy odtworzone z raportów (tryb śledczy). */
export function validateBenchmarkTracks(raw: unknown): BenchmarkTracksFile {
  const c: Check = checker("tracks/benchmarks.json");
  c(isObj(raw), "$", "expected an object");
  c(isObj(raw.vessels), "$.vessels", "expected an object keyed by window id");
  c(isObj(raw.meta), "$.meta", "expected an object keyed by window id");
  for (const [id, rows] of Object.entries(raw.vessels)) {
    c(Array.isArray(rows) && rows.length > 1, `$.vessels.${id}`, "track needs at least 2 points");
    rows.forEach((r, i) => {
      c(Array.isArray(r) && r.length >= 6 && r.slice(0, 5).every(isNum), `$.vessels.${id}[${i}]`, "expected [t, lat, lon, sog, cog, ais]");
    });
    const m = (raw.meta as Record<string, unknown>)[id];
    c(isObj(m), `$.meta.${id}`, "missing metadata for track");
    c(isStr(m.name), `$.meta.${id}.name`, "missing name");
    c(Array.isArray(m.damaged), `$.meta.${id}.damaged`, "expected a list");
    m.damaged.forEach((d, i) => {
      c(isObj(d) && isIsoUtc(d.failure_utc), `$.meta.${id}.damaged[${i}].failure_utc`, "expected ISO UTC");
      c(isStrOrNull(d.asset_id) && isStr(d.failure_source), `$.meta.${id}.damaged[${i}]`, "expected asset_id and failure_source");
    });
    c(Array.isArray(m.waypoints), `$.meta.${id}.waypoints`, "expected a list");
  }
  return raw as unknown as BenchmarkTracksFile;
}

/** validation_report.json: podsumowanie walidacji (ekran Limitations, epizody na uszkodzonych obiektach). */
export function validateValidationReport(raw: unknown): ValidationReportFile {
  const c: Check = checker("validation_report.json");
  c(isObj(raw), "$", "expected an object");
  c(isObj(raw.summary) && isStr(raw.summary.benchmarks) && isStr(raw.summary.false_alerts), "$.summary", "expected benchmarks and false_alerts text");
  c(isObj(raw.frozen_config) && isNum(raw.frozen_config.alert), "$.frozen_config", "expected frozen config with thresholds");
  c(Array.isArray(raw.benchmarks), "$.benchmarks", "expected a list");
  raw.benchmarks.forEach((b, i) => {
    c(isObj(b) && isStr(b.id) && typeof b.pass === "boolean", `$.benchmarks[${i}]`, "expected id and pass");
    c(Array.isArray(b.damaged_assets), `$.benchmarks[${i}].damaged_assets`, "expected a list");
    b.damaged_assets.forEach((d, j) => {
      const path = `$.benchmarks[${i}].damaged_assets[${j}]`;
      c(isObj(d) && isStr(d.asset) && isIsoUtc(d.failure_utc), path, "expected asset and failure_utc");
      if (d.episode_score !== undefined) {
        c(isNum(d.episode_score), `${path}.episode_score`, "expected a number");
        c(isIsoUtc(d.episode_start_utc) && isIsoUtc(d.episode_end_utc), path, "episode_score needs episode_start_utc and episode_end_utc");
      }
    });
  });
  c(raw.concerns === undefined || (Array.isArray(raw.concerns) && raw.concerns.every(isStr)), "$.concerns", "expected a list of strings");
  return raw as unknown as ValidationReportFile;
}

const OPTICAL_STATUSES: readonly WireOpticalSceneStatus[] = [
  "measured", "position_only", "cloud_over_anchorage", "cloudy_in_catalogue", "no_data_at_anchorage", "no_target",
];
const isChipPath = (v: unknown) => v === undefined || (isStr(v) && /^[\w./-]+\.png$/.test(v) && !v.includes(".."));

/** optical_context.json: kontekst Sentinel-2 po incydencie (tryb Forensics). */
export function validateOpticalContext(raw: unknown): OpticalContextFile {
  const c: Check = checker("optical_context.json");
  c(isObj(raw), "$", "expected an object");
  c(isNum(raw.schema_version) && isIsoUtc(raw.generated_utc), "$", "expected schema_version and generated_utc");
  c(isStr(raw.source) && isStr(raw.license) && isStr(raw.note), "$", "expected source, license and note");
  c(Array.isArray(raw.items), "$.items", "expected a list");
  raw.items.forEach((it, i) => {
    const path = `$.items[${i}]`;
    c(isObj(it) && isStr(it.id) && isStr(it.window_id) && isStr(it.vessel_name) && isStr(it.title) && isStr(it.summary), path, "expected id, window_id, vessel_name, title, summary");
    const rp = it.reported_position;
    c(isObj(rp) && isNum(rp.lat) && isNum(rp.lon) && isStr(rp.source), `${path}.reported_position`, "expected lat, lon, source");
    c(Math.abs(rp.lat) <= 90 && Math.abs(rp.lon) <= 180, `${path}.reported_position`, "position out of WGS84 range");
    const st = it.reported_stay;
    c(isObj(st) && isIsoUtc(st.from_utc) && isIsoUtc(st.to_utc) && Array.isArray(st.sources), `${path}.reported_stay`, "expected from_utc, to_utc, sources");
    c(isNum(it.vessel_length_m), `${path}.vessel_length_m`, "expected a number");
    c(Array.isArray(it.scenes), `${path}.scenes`, "expected a list");
    it.scenes.forEach((s, j) => {
      const sp = `${path}.scenes[${j}]`;
      c(isObj(s) && isStr(s.item_id) && isIsoUtc(s.datetime_utc), sp, "expected item_id and datetime_utc");
      c(OPTICAL_STATUSES.includes(s.status as WireOpticalSceneStatus), `${sp}.status`, `expected one of ${OPTICAL_STATUSES.join(", ")}`);
      c(isNum(s.sun_elevation_deg), `${sp}.sun_elevation_deg`, "expected a number");
      c(isChipPath(s.chip_zoom) && isChipPath(s.chip_context), sp, "chip paths must be relative .png paths");
      const d = s.detection;
      if (s.status === "measured" || s.status === "position_only") {
        c(isObj(d) && isNum(d.lat) && isNum(d.lon) && isNum(d.distance_from_reported_anchorage_m), `${sp}.detection`, "expected lat, lon, distance");
        if (s.status === "measured") c(isNum(d.length_m) && isNum(d.width_m), `${sp}.detection`, "measured scene needs length_m and width_m");
      }
    });
  });
  return raw as unknown as OpticalContextFile;
}

export interface OptionalResult<T> {
  data: T | null;
  /** Komunikat dla nagłówka (brak pliku albo zły kształt); null = wszystko w porządku. */
  warning: string | null;
}

/**
 * Plik opcjonalny: brak (raw === undefined) → warstwa ukryta z ostrzeżeniem.
 * Zły kształt: strict → wyjątek (dev), w przeciwnym razie warstwa ukryta i ostrzeżenie (prod).
 */
export function parseOptional<T>(
  file: string,
  raw: unknown,
  validate: (raw: unknown) => T,
  opts: { strict: boolean; missingHint: string },
): OptionalResult<T> {
  if (raw === undefined) return { data: null, warning: `${file} missing: ${opts.missingHint}. Layer hidden.` };
  try {
    return { data: validate(raw), warning: null };
  } catch (e) {
    if (opts.strict) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    return { data: null, warning: `${file} failed validation (${msg}). Layer hidden.` };
  }
}

const SAR_RESULTS: readonly WireSarResult[] = [
  "matched", "position_integrity_candidate", "unmatched", "unmatched_near_asset", "unmatched_no_ais", "unmatched_ais_ambiguous",
  "unmatched_low_reception",
];
const SAR_COVERAGE = ["recorded_ais", "recorded_ais_outside_snapshot", "no_reception_in_subset", "none"];

function checkChip(c: Check, v: unknown, path: string) {
  if (v === null || v === undefined) return;
  c(isObj(v), path, "expected chip object or null");
  c(isStr(v.path) && /^sar_chips\/[\w.-]+\/\d+\.png$/.test(v.path), `${path}.path`, "expected sar_chips/<scene>/<n>.png");
  c(isNum(v.size_px) && isNum(v.pixel_m) && isNum(v.north_deg), path, "size_px, pixel_m, north_deg must be numbers");
  c(Array.isArray(v.echo_px) && v.echo_px.length === 2 && v.echo_px.every(isNum), `${path}.echo_px`, "expected [x, y]");
  c(v.ais_px === null || (Array.isArray(v.ais_px) && v.ais_px.length === 2 && v.ais_px.every(isNum)), `${path}.ais_px`, "expected [x, y] or null");
}

const isLat = (v: unknown) => isNum(v) && v >= -90 && v <= 90;
const isLon = (v: unknown) => isNum(v) && v >= -180 && v <= 180;

export function validateSarDetections(raw: unknown): SarDetectionsFile {
  const c: Check = checker("sar_detections.json");
  c(isObj(raw), "$", "expected an object");
  c(raw.schema_version === 1, "$.schema_version", "expected 1");
  c(isStr(raw.license) && isStr(raw.source), "$", "missing source/license");
  c(Array.isArray(raw.scenes), "$.scenes", "expected an array");
  raw.scenes.forEach((s: unknown, i: number) => {
    const at = `scenes[${i}]`;
    c(isObj(s) && isStr(s.id) && s.id.length > 0, `${at}.id`, "missing scene id");
    c(isIsoUtc(s.t_utc), `${at}.t_utc`, "expected ISO UTC");
    c(SAR_COVERAGE.includes(s.ais_coverage as string), `${at}.ais_coverage`, `unknown ais_coverage ${JSON.stringify(s.ais_coverage)}`);
    c(Array.isArray(s.subset_bbox) && s.subset_bbox.length === 4 && s.subset_bbox.every(isNum), `${at}.subset_bbox`, "expected bbox");
    checkPolygonal(c, s.footprint, `${at}.footprint`);
    c(Array.isArray(s.detections), `${at}.detections`, "expected an array");
    s.detections.forEach((d: unknown, j: number) => {
      const dt = `${at}.detections[${j}]`;
      c(isObj(d) && isStr(d.id), `${dt}.id`, "missing id");
      c(isLat(d.lat) && isLon(d.lon), dt, "lat/lon out of range");
      c(SAR_RESULTS.includes(d.result as WireSarResult), `${dt}.result`, `unknown result ${JSON.stringify(d.result)}`);
      c(isStrOrNull(d.vessel_id) && isNumOrNull(d.offset_m), dt, "vessel_id/offset_m must be string/number or null");
      c(isNum(d.length_m_rough) && isNum(d.peak_db), dt, "length_m_rough/peak_db must be numbers");
      if (d.ais_at_acquisition !== undefined)
        c(isObj(d.ais_at_acquisition) && isLat(d.ais_at_acquisition.lat) && isLon(d.ais_at_acquisition.lon), `${dt}.ais_at_acquisition`, "expected {lat, lon}");
      checkChip(c, d.chip, `${dt}.chip`);
    });
  });
  c(Array.isArray(raw.dark_vessel_cards), "$.dark_vessel_cards", "expected an array");
  raw.dark_vessel_cards.forEach((d: unknown, i: number) => {
    const at = `dark_vessel_cards[${i}]`;
    c(isObj(d) && isStr(d.id) && isStr(d.scene_id) && isStr(d.asset_id), at, "missing id/scene_id/asset_id");
    c(isIsoUtc(d.t_utc), `${at}.t_utc`, "expected ISO UTC");
    c(isLat(d.lat) && isLon(d.lon), at, "lat/lon out of range");
    checkChip(c, d.chip, `${at}.chip`);
  });
  return raw as unknown as SarDetectionsFile;
}
