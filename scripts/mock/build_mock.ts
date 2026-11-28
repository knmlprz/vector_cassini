/**
 * Generator DANYCH PRZYKŁADOWYCH (mock) w docelowym formacie public/data/.
 * Nic tu nie pochodzi z prawdziwego AIS, a nazwy statków są fikcyjne.
 *
 * Zapisuje:
 *   public/data/alerts_deck.json     statki w snapshocie: wynik, wymiary, poziom dowodu, uzasadnienie, blind spots, incydenty
 *   public/data/tracks/snapshot.json ślady wszystkich statków w oknie snapshotu
 *
 * Wynik (Cable Risk Score) liczy się TUTAJ, z public/data/scoring_config.json, a nie w przeglądarce.
 * Docelowo te same pliki zapisze pipeline w Pythonie; kontrakt: lib/data/contract.ts.
 *
 * Użycie:
 *   npm run data:mock                                  # snapshot domyślny
 *   npm run data:mock -- --snapshot 2026-11-28T12:00:00Z
 * Po nim uruchom `npm run data:manifest` (robi to też `npm run data:mock`).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FLAGS } from "../../lib/flags";
import {
  bearingDeg, distKm, makeRoute, nearestOnLine, nearestOnParts, offsetLL, pointAt, pointInPoly, routeDistOf, toLL,
  type LL, type LonLat, type Route,
} from "../../lib/geo";
import { DAY, H, MIN, f1, fmtDur } from "../../lib/time";
import { trackState } from "../../lib/track";
import type {
  Asset, Incident, IncidentEvent, Risk, RiskCategory, RiskDims, SarPass, Ship, ShipState,
  ShipType, TrackPoint,
} from "../../lib/types";
import {
  SCHEMA_VERSION, type AlertsDeckFile, type AssetsFile, type CablesFile, type ScoringConfigFile, type TrackRow,
  type TracksFile, type WireIncident, type WireVessel,
} from "../../lib/data/contract";
import { buildSeabed } from "../../lib/data/seabed";
import {
  TRAP_LABEL, buildSarCatalog, buildTraps, lastPassOver, nearestTrap, seaStateAt, trapName, trapsAt, type Trap,
} from "../../lib/data/context";
import type { SarCatalogFile, SeaStateFile, TrapsFile } from "../../lib/data/contract";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA = path.join(ROOT, "public/data");

// ── chwila snapshotu ─────────────────────────────────────────────
const DEFAULT_SNAPSHOT = "2026-11-28T12:00:00Z";
function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const snapArg = argValue("--snapshot") ?? DEFAULT_SNAPSHOT;
const NOW = Math.floor(Date.parse(snapArg) / MIN) * MIN;
if (!Number.isFinite(NOW)) throw new Error(`--snapshot: nieprawidłowa data ${snapArg}`);

const readJson = <T,>(name: string): T => JSON.parse(readFileSync(path.join(DATA, name), "utf8")) as T;
const CONFIG = readJson<ScoringConfigFile>("scoring_config.json");

// Geometria obiektów WYŁĄCZNIE z danych źródłowych (scripts/fetch_seabed_data.py). Scenariusze poniżej
// są zakotwiczone w tej geometrii (przecięcia, rejsy równoległe do kabla), a nie w zaszytych współrzędnych.
const SEABED = buildSeabed(readJson<CablesFile>("cables.geojson"), readJson<AssetsFile>("assets.json"));
// Kontekst z prawdziwych danych: pułapki (fetch_traps.py), przeloty Sentinel-1 (sentinel1_search.py),
// stan morza (fetch_sea_state.py). Wymiar trap_distance i kategoria „pułapka” liczą się z traps.geojson.
const TRAPS = buildTraps(readJson<TrapsFile>("traps.geojson"));
const SAR_CATALOG = buildSarCatalog(readJson<SarCatalogFile>("sar_passes.json"));
const SEA = readJson<SeaStateFile>("sea_state.json");

function asset(id: string): Asset {
  const a = SEABED.assetById[id];
  if (!a) throw new Error(`Obiekt ${id} nie ma geometrii w public/data/assets.json (uruchom fetch_seabed_data.py)`);
  return a;
}

/** Odległość wzdłuż trasy, w której trasa najbardziej zbliża się do obiektu (np. przecięcie kabla). */
function crossingOnRoute(route: Route, a: Asset, stepKm = 0.1): { d: number; km: number; at: LL } {
  let best = { d: 0, km: Infinity, at: route.pts[0] };
  for (let d = 0; d <= route.len; d += stepKm) {
    const { p } = pointAt(route, d);
    const n = nearestOnParts(p, a.parts);
    if (n.km < best.km) best = { d, km: n.km, at: p };
  }
  return best;
}

/**
 * Odcinek równoległy do obiektu: wycinek jego najbliższej linii wokół punktu `near`
 * (±halfKm wzdłuż kabla), przesunięty w bok o offsetKm. Kierunek: z północy na południe albo ku punktowi `towards`.
 */
function parallelSection(a: Asset, near: LL, halfKm: number, offsetKm: number, towards?: LL): LL[] {
  const n = nearestOnParts(near, a.parts);
  const line = a.parts[n.part];
  const r = makeRoute(line);
  const s0 = r.cum[n.seg] + n.f * (r.cum[n.seg + 1] - r.cum[n.seg]);
  const from = Math.max(0, s0 - halfKm);
  const to = Math.min(r.len, s0 + halfKm);
  const pts: LL[] = [pointAt(r, from).p];
  r.cum.forEach((c, i) => {
    if (c > from && c < to) pts.push(r.pts[i]);
  });
  pts.push(pointAt(r, to).p);
  const flip = towards
    ? distKm(pts[0], towards) < distKm(pts[pts.length - 1], towards)
    : pts[0][0] < pts[pts.length - 1][0];
  if (flip) pts.reverse();
  return pts.map((p, i) => {
    const a0 = pts[Math.max(0, i - 1)];
    const a1 = pts[Math.min(pts.length - 1, i + 1)];
    return offsetLL(p, bearingDeg(a0, a1) + 90, offsetKm);
  });
}

/** Statek w trakcie generowania: stan liczony funkcją, ślad próbkowany na końcu. */
type GenShip = Omit<Ship, "track" | "blindSpots"> & { stateAt: (t: number) => ShipState; trackStep?: number };

const KN = 1.852;

// ── deterministyczny RNG ─────────────────────────────────────────
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261128);
const rand = (a: number, b: number) => a + (b - a) * rnd();
const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
const digits = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join("");
const letters = (n: number) =>
  Array.from({ length: n }, () => "ABCDEFGHJKLMNPRSTUVWXYZ"[Math.floor(rnd() * 23)]).join("");

// ── tory wodne (lon, lat) ────────────────────────────────────────
const LANES: Record<string, { pts: LonLat[]; ports: [string, string] }> = {
  MAIN: {
    pts: [
      [10.2, 54.47], [10.7, 54.55], [11.2, 54.6], [11.9, 54.45], [12.35, 54.52], [12.7, 54.65],
      [13.2, 54.85], [14.45, 55.25], [15.5, 55.55], [16.6, 55.75], [17.8, 56.5], [19.3, 57.3],
      [20.2, 58.2], [21.3, 59.0], [22.5, 59.4], [23.8, 59.6], [25.0, 59.75], [26.35, 59.9],
      [27.0, 59.87], [27.6, 59.84], [28.15, 59.78],
    ],
    ports: ["DE KEL", "RU ULU"],
  },
  GDANSK: { pts: [[18.72, 54.47], [18.95, 54.62], [18.6, 55.0], [17.2, 55.35], [16.6, 55.75]], ports: ["PL GDN", "DE HAM"] },
  GDANSK_N: { pts: [[18.72, 54.47], [18.95, 54.62], [19.3, 55.4], [19.5, 56.6], [19.3, 57.3]], ports: ["PL GDN", "FI HEL"] },
  KLAIPEDA: { pts: [[21.05, 55.72], [20.5, 55.85], [19.5, 56.6], [19.3, 57.3]], ports: ["LT KLJ", "FI KTK"] },
  RIGA: {
    pts: [[23.95, 57.12], [23.6, 57.4], [23.1, 57.75], [22.4, 57.85], [21.6, 57.75], [20.2, 58.2]],
    ports: ["LV RIX", "NL RTM"],
  },
  STOCKHOLM: { pts: [[19.35, 59.45], [20.4, 59.5], [21.3, 59.45], [22.5, 59.4]], ports: ["SE STO", "EE TLL"] },
  STOCKHOLM_S: { pts: [[19.35, 59.45], [19.6, 58.9], [20.2, 58.2]], ports: ["SE STO", "PL GDY"] },
  HEL_TAL: { pts: [[24.95, 60.1], [24.85, 59.8], [24.77, 59.5]], ports: ["FI HEL", "EE TLL"] },
  BOTHNIA: {
    pts: [[19.6, 59.5], [19.55, 59.95], [19.3, 60.3], [19.6, 61.0], [20.1, 61.8], [20.7, 62.6]],
    ports: ["SE STO", "SE UME"],
  },
  SWINO: { pts: [[14.27, 53.98], [14.32, 54.25], [14.55, 54.85], [14.45, 55.25]], ports: ["PL SWI", "SE YST"] },
  ROSTOCK: { pts: [[12.1, 54.2], [12.15, 54.4], [12.4, 54.6], [12.8, 54.95], [13.15, 55.32]], ports: ["DE RSK", "SE TRG"] },
  ORESUND: {
    pts: [[12.65, 56.05], [12.8, 55.75], [12.85, 55.5], [12.85, 55.25], [13.3, 55.0], [14.45, 55.25]],
    ports: ["NO OSL", "PL GDN"],
  },
};
const ROUTE: Record<string, Route> = Object.fromEntries(
  Object.entries(LANES).map(([k, v]) => [k, makeRoute(v.pts.map(toLL))]),
);

// ── flagi i MMSI ─────────────────────────────────────────────────
const COMMON_FLAGS = ["PL", "DE", "DK", "SE", "FI", "EE", "LV", "LT", "NL", "MT", "PA", "LR", "MH", "CY", "AG", "PT", "NO", "BS"];
const mmsiFor = (flag: string) => `${FLAGS[flag].mid}${digits(6)}`;
const imo = () => `9${digits(6)}`;

// ── nazwy (fikcyjne) ─────────────────────────────────────────────
const N1 = ["BALTIC", "NORDIC", "AMBER", "POLAR", "OCEAN", "GOLDEN", "SILVER", "NORTHERN", "WHITE", "BLUE", "IRON", "ARCTIC", "EASTERN", "GRAND", "LUNAR", "SOLAR", "MISTRAL", "CRIMSON", "STORM", "HANSA"];
const N2 = ["WIND", "SPIRIT", "TRADER", "PIONEER", "EXPRESS", "FORTUNE", "HARMONY", "HORIZON", "FALCON", "HERON", "CREST", "PEARL", "GLORY", "DAWN", "BREEZE", "STREAM", "CARRIER", "MARINER", "NAVIGATOR", "WAVE", "TERN", "GANNET"];
const usedNames = new Set(["NORDIC VEGA", "AURORA BAY", "MARIS K", "AMBER LYNX", "KORAL STAR"]);
function shipName(): string {
  for (;;) {
    const n = `${pick(N1)} ${pick(N2)}`;
    if (!usedNames.has(n)) {
      usedNames.add(n);
      return n;
    }
  }
}

// ── ryzyko ───────────────────────────────────────────────────────
/** Cable Risk Score wg scoring_config.json: ważona średnia geometryczna z podłogą; pułapka zeruje wynik. */
function riskScore(d: RiskDims, trap = false): number {
  if (trap && CONFIG.trap_zeroes_score) return 0;
  const w = CONFIG.weights;
  const parts: [number, number][] = [
    [d.proximity, w.proximity], [d.anchor, w.anchor_reach], [d.behavior, w.behavior], [d.trap, w.trap_distance],
  ];
  const W = parts.reduce((s, [, wi]) => s + wi, 0);
  const lg = parts.reduce((s, [x, wi]) => s + wi * Math.log(Math.max(CONFIG.floor, x)), 0);
  return Math.exp(lg / W);
}
/** Mock nie ma kursu dziobu ani gęstego AIS: cechy 2 i 4 to „brak danych”, a 1 i 3 są syntetyczne. */
const MOCK_FEATURES: Risk["features"] = {
  speed_drop: "synthetic", heading_divergence: "missing", slow_distance: "synthetic", speed_jitter: "missing",
};
function mkRisk(dims: RiskDims, category: RiskCategory, reasons: string[]): Risk {
  return { score: riskScore(dims, category === "trap"), dims, category, reasons, features: { ...MOCK_FEATURES } };
}

// ── stan statku ──────────────────────────────────────────────────
function laneState(route: Route, s0: number, kn: number, lateral: number, phase: number) {
  const L = route.len;
  return (t: number): ShipState => {
    const d = s0 + (kn * KN * (t - NOW)) / H;
    const m = ((d % (2 * L)) + 2 * L) % (2 * L);
    const fwd = m <= L;
    const along = fwd ? m : 2 * L - m;
    const { p, brg } = pointAt(route, along);
    const cog = fwd ? brg : (brg + 180) % 360;
    const lat = lateral * Math.min(1, along / 6, (L - along) / 6);
    const q = offsetLL(p, cog + 90, lat);
    const sog = kn * (0.97 + 0.03 * Math.sin(t / (7 * MIN) + phase));
    return { t, lat: q[0], lon: q[1], sog, cog, ais: "on", aLat: q[0], aLon: q[1], kLat: q[0], kLon: q[1], kT: t };
  };
}
function laneFwdAtNow(route: Route, s0: number) {
  const L = route.len;
  return ((s0 % (2 * L)) + 2 * L) % (2 * L) <= L;
}

function anchoredState(p: LL, baseCog: number, phase: number) {
  return (t: number): ShipState => {
    const cog = (baseCog + 25 * Math.sin(t / (23 * MIN) + phase) + 360) % 360;
    return { t, lat: p[0], lon: p[1], sog: 0.1, cog, ais: "on", aLat: p[0], aLon: p[1], kLat: p[0], kLon: p[1], kT: t };
  };
}

function zigzag(center: LonLat, axisBrg: number, legs: number, legKm: number, widthKm: number): Route {
  const c = toLL(center);
  const pts: LL[] = [];
  for (let i = 0; i <= legs; i++) {
    const base = offsetLL(c, axisBrg, (i - legs / 2) * legKm);
    pts.push(offsetLL(base, axisBrg + 90, i % 2 ? widthKm / 2 : -widthKm / 2));
  }
  return makeRoute(pts);
}

interface ScriptOpts {
  route: Route;
  t0: number;
  t1: number;
  speed: (t: number) => number;
  ref: { t: number; d: number };
  aisOff?: (t: number) => boolean;
  spoof?: (t: number) => number; // 0..1
  spoofBrg?: number;
  spoofKm?: number;
  step?: number;
}

/** Całkuje prędkość wzdłuż trasy → ślad z pozycją prawdziwą i raportowaną w AIS. */
function buildTrack(o: ScriptOpts): TrackPoint[] {
  const step = o.step ?? 30_000;
  const times: number[] = [];
  const D: number[] = [];
  let acc = 0;
  for (let t = o.t0; t <= o.t1; t += step) {
    times.push(t);
    D.push(acc);
    acc += (o.speed(t) * KN * step) / H;
  }
  const iRef = Math.min(times.length - 1, Math.max(0, Math.round((o.ref.t - o.t0) / step)));
  const shift = o.ref.d - D[iRef];
  const out: TrackPoint[] = [];
  let known: { lat: number; lon: number; t: number } | null = null;
  for (let k = 0; k < times.length; k++) {
    const t = times[k];
    const d = D[k] + shift;
    const { p, brg } = pointAt(o.route, d);
    const sog = d <= 0 || d >= o.route.len ? 0 : o.speed(t);
    let aLat = p[0];
    let aLon = p[1];
    const sp = o.spoof?.(t) ?? 0;
    if (sp > 0) {
      const q = offsetLL(p, o.spoofBrg ?? 270, (o.spoofKm ?? 0) * sp);
      aLat = q[0];
      aLon = q[1];
    }
    const off = o.aisOff?.(t) ?? false;
    if (!off) known = { lat: aLat, lon: aLon, t };
    out.push({
      t, lat: p[0], lon: p[1], sog, cog: brg, ais: off ? "off" : "on", aLat, aLon,
      kLat: known?.lat ?? aLat, kLon: known?.lon ?? aLon, kT: known?.t ?? t,
    });
  }
  return out;
}

const wobble = (t: number, amp: number, period = 9 * MIN) => amp * Math.sin(t / period);
const ramp = (t: number, a: number, b: number, edge = 8 * MIN) =>
  t < a || t > b ? 0 : Math.min(1, (t - a) / edge, (b - t) / edge);

// ── narzędzia do incydentów ──────────────────────────────────────
const slice = (tr: TrackPoint[], a: number, b: number) => tr.filter((p) => p.t >= a && p.t <= b);

function distNm(tr: TrackPoint[], a: number, b: number) {
  let km = 0;
  for (let i = 1; i < tr.length; i++) {
    if (tr[i].t < a || tr[i].t > b) continue;
    km += distKm([tr[i - 1].lat, tr[i - 1].lon], [tr[i].lat, tr[i].lon]);
  }
  return km / KN;
}

function minDistKm(tr: TrackPoint[], assetId: string, a: number, b: number) {
  const parts = asset(assetId).parts;
  let best = Infinity;
  for (const p of tr) if (p.t >= a && p.t <= b) best = Math.min(best, nearestOnParts([p.lat, p.lon], parts).km);
  return best;
}

/** Momenty przecięcia (lokalne minima odległości < maxKm). */
function crossings(tr: TrackPoint[], assetId: string, a: number, b: number, maxKm = 0.8) {
  const parts = asset(assetId).parts;
  const ds = tr.map((p) => nearestOnParts([p.lat, p.lon], parts).km);
  const out: { t: number; km: number; sog: number }[] = [];
  for (let i = 1; i < tr.length - 1; i++) {
    if (tr[i].t < a || tr[i].t > b) continue;
    if (ds[i] <= ds[i - 1] && ds[i] < ds[i + 1] && ds[i] < maxKm) out.push({ t: tr[i].t, km: ds[i], sog: tr[i].sog });
  }
  return out;
}

const m = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${f1(km)} km`);

// ── zakres czasu danych ──────────────────────────────────────────
const T0 = NOW - 6.5 * H;
const T1 = NOW;

// ═════════════════════════════════════════════════════════════════
// Statki ze scenariuszem
// ═════════════════════════════════════════════════════════════════
const ships: GenShip[] = [];

const SAR_PASSES: SarPass[] = [
  {
    id: "S1C-IW-0215",
    t: NOW - 135 * MIN,
    sat: "Sentinel-1C",
    synthetic: true,
    poly: ([[17.3, 55.4], [19.9, 55.2], [21.2, 58.9], [18.4, 59.1]] as LonLat[]).map(toLL),
    detections: [],
  },
  {
    id: "S1D-IW-0105",
    t: NOW - 65 * MIN,
    sat: "Sentinel-1D",
    synthetic: true,
    poly: ([[23.2, 59.2], [27.8, 59.4], [27.6, 60.4], [23.0, 60.2]] as LonLat[]).map(toLL),
    detections: [],
  },
];
const [PASS1, PASS2] = SAR_PASSES;

// ── A: NORDIC VEGA — ciągnięcie kotwicy nad Estlink 2 ────────────
{
  const route = makeRoute(([
    [28.15, 59.78], [27.6, 59.84], [27.0, 59.87], [26.35, 59.9], [25.6, 59.82], [25.0, 59.75],
    [24.4, 59.68], [23.8, 59.6], [22.5, 59.4], [21.3, 59.0], [20.2, 58.2], [19.3, 57.3], [17.8, 56.5],
  ] as LonLat[]).map(toLL));
  const a0 = NOW - 4 * H;
  const a1 = NOW - 36 * MIN;
  const speed = (t: number) => (t < a0 ? 11.2 + wobble(t, 0.2) : t < a1 ? 6.3 + wobble(t, 0.35, 5 * MIN) : 10.6 + wobble(t, 0.2));
  // Start zwalniania ~4 km przed przecięciem toru z Estlink 2 (trasa kabla z OSM, assets.json).
  const slowStart = Math.max(0, crossingOnRoute(route, asset("estlink2")).d - 4);
  const track = buildTrack({ route, t0: T0, t1: T1, speed, ref: { t: a0, d: slowStart } });
  const inc = slice(track, a0 - 25 * MIN, a1 + 20 * MIN);
  const st2 = trackState(track, PASS2.t);
  const cross = crossings(track, "estlink2", a0, a1);
  if (!cross.length) throw new Error("Scenariusz A: trasa nie przecina Estlink 2 w oknie incydentu");
  const events: IncidentEvent[] = ([
    { t: a0, kind: "speed", text: "Speed drop 11.2 → 6.3 kn with no course change and no navigational reason" },
    ...cross.map((c) => ({ t: c.t, kind: "cable" as const, text: `Crossed Estlink 2 at ${f1(c.sog)} kn (distance ${m(c.km)})` })),
    { t: PASS2.t, kind: "sar", text: "Sentinel-1D: radar echo matches the AIS position (sample pass)" },
    { t: a1, kind: "speed", text: "Back to 10.6 kn — anchor possibly raised" },
  ] as IncidentEvent[]).sort((x, y) => x.t - y.t);
  const incident: Incident = {
    id: "INC-A-0412",
    shipId: "nordic-vega",
    type: "ANCHOR_DRAG",
    title: "Probable anchor drag",
    start: a0, end: a1, ongoing: false,
    assetIds: ["estlink2"],
    severity: "high",
    evidence: "RADAR_CONFIRMED",
    summary:
      "The tanker slowed by 44% with no course change and no navigational reason, crossed Estlink 2 at reduced speed and kept going like that for over 3 h. The December 2024 incident showed the same pattern.",
    metrics: [
      ["Time at reduced speed", fmtDur(a1 - a0)],
      ["Distance at reduced speed", `${f1(distNm(track, a0, a1))} nm`],
      ["Speed drop", "−44% (11.2 → 6.3 kn)"],
      ["Min. distance to Estlink 2", m(minDistKm(track, "estlink2", a0, a1))],
      ["Assets crossed", "Estlink 2"],
      // EMODnet DTM (data/derived/dtm_gulf_finland.tif) w miejscu przecięcia: ok. 75 m
      ["Depth (EMODnet)", "approx. 75 m at the cable · within anchor reach"],
    ],
    events,
    track: inc,
    trackReconstructed: false,
    sar: [{ t: PASS2.t, sat: PASS2.sat, lat: st2.lat, lon: st2.lon, match: "ok" }],
    status: "Open — awaiting operator decision",
  };
  ships.push({
    id: "nordic-vega", name: "NORDIC VEGA", mmsi: mmsiFor("CK"), imo: imo(), callsign: `E5U${digits(4)}`,
    flag: "CK", type: "tanker", length: 228, beam: 32, draught: 11.8, destination: "EG PSD",
    eta: (NOW + 9 * DAY), built: 2006, navStatus: "Under way using engine",
    risk: mkRisk({ proximity: 0.95, anchor: 0.9, behavior: 0.92, trap: 0.85 }, "anomaly", [
      "Speed 44% below typical for this vessel and lane, for 3 h 24 min.",
      "Crossed Estlink 2 at reduced speed.",
      "Depth 62–84 m: an anchor on ~250 m of chain reaches the seabed.",
    ]),
    evidence: "RADAR_CONFIRMED",
    incidents: [incident],
    stateAt: (t) => trackState(track, t),
  });
}

// ── B: AURORA BAY — wyłączony AIS nad kablem BCS ─────────────────
{
  const route = makeRoute(([
    [14.45, 55.25], [15.5, 55.55], [16.6, 55.75], [17.8, 56.5], [19.3, 57.3], [20.2, 58.2],
    [21.3, 59.0], [22.5, 59.4], [23.8, 59.6], [25.0, 59.75],
  ] as LonLat[]).map(toLL));
  const g0 = NOW - 170 * MIN;
  const g1 = NOW - 80 * MIN;
  const s0 = NOW - 160 * MIN;
  const s1 = NOW - 90 * MIN;
  const speed = (t: number) => (t >= s0 && t <= s1 ? 5.2 + wobble(t, 0.3, 4 * MIN) : 12.1 + wobble(t, 0.2));
  // Echo Sentinel-1 nad kablem: przelot PASS1 w miejscu, gdzie tor przecina BCS (trasa z assets.json).
  const dRef = crossingOnRoute(route, asset("bcs")).d;
  const track = buildTrack({
    route, t0: T0, t1: T1, speed, ref: { t: PASS1.t, d: dRef },
    aisOff: (t) => t >= g0 && t < g1,
  });
  const st1 = trackState(track, PASS1.t);
  const before = trackState(track, g0 - 1000);
  const after = trackState(track, g1 + 1000);
  const jump = distKm([before.aLat, before.aLon], [after.aLat, after.aLon]);
  const avg = jump / KN / ((g1 - g0) / H);
  const echoKm = nearestOnParts([st1.lat, st1.lon], asset("bcs").parts).km;
  const preKm = dRef - routeDistOf(route, [before.lat, before.lon]);
  const incident: Incident = {
    id: "INC-B-0438",
    shipId: "aurora-bay",
    type: "AIS_GAP",
    title: "AIS switched off over the BCS cable",
    start: g0, end: g1, ongoing: false,
    assetIds: ["bcs"],
    severity: "high",
    evidence: "DARK",
    summary:
      `The bulk carrier stopped transmitting AIS ${f1(preKm)} km before the BCS East-West Interlink cable. During the gap Sentinel-1 recorded an echo with no AIS signal right over the cable. When AIS resumed, the position had moved only as far as ~6 kn allows, not the typical 12 kn.`,
    metrics: [
      ["AIS gap length", fmtDur(g1 - g0)],
      ["Displacement on resume", `${f1(jump)} km`],
      ["Avg. speed in gap", `${f1(avg)} kn (typical 12.1)`],
      ["SAR echo to cable", m(echoKm)],
      ["Evidence level", "dark vessel (echo without AIS)"],
      ["Depth (EMODnet)", "48–55 m · within anchor reach"],
    ],
    events: [
      { t: g0, kind: "ais", text: "Last AIS message (12.1 kn, course 049°)" },
      { t: s0, kind: "speed", text: "Reconstruction: slowed to ~5 kn" },
      { t: PASS1.t, kind: "sar", text: `Sentinel-1C (sample pass): echo without AIS, ${m(echoKm)} from the BCS cable` },
      { t: g1, kind: "ais", text: `AIS resumed — position ${f1(jump)} km further on` },
    ],
    track: slice(track, g0 - 25 * MIN, g1 + 20 * MIN),
    trackReconstructed: false,
    sar: [{ t: PASS1.t, sat: PASS1.sat, lat: st1.lat, lon: st1.lon, match: "dark" }],
    status: "Open — awaiting operator decision",
  };

  // starszy incydent: krótka luka AIS w Zatoce Fińskiej (3 dni temu)
  const oRoute = makeRoute(([[25.6, 59.82], [25.0, 59.75], [24.4, 59.68], [23.8, 59.6], [22.5, 59.4]] as LonLat[]).map(toLL));
  const ob = NOW - 3 * DAY - 5 * H;
  const og0 = ob + 30 * MIN;
  const og1 = og0 + 52 * MIN;
  const oTrack = buildTrack({
    route: oRoute, t0: ob, t1: ob + 2.4 * H, speed: (t) => 11.8 + wobble(t, 0.3),
    ref: { t: og0 + 26 * MIN, d: crossingOnRoute(oRoute, asset("balticconnector")).d },
    aisOff: (t) => t >= og0 && t < og1,
  });
  const old: Incident = {
    id: "INC-B-0391",
    shipId: "aurora-bay",
    type: "AIS_GAP",
    title: "Short AIS gap near Balticconnector",
    start: og0, end: og1, ongoing: false,
    assetIds: ["balticconnector"],
    severity: "low",
    evidence: "AIS_ONLY",
    summary:
      "The AIS gap lasted 52 min. Speed before and after is consistent (~11.8 kn) and the displacement matches a normal passage. There was no Sentinel-1 pass to confirm it.",
    metrics: [
      ["AIS gap length", "52 min"],
      ["Avg. speed in gap", "11.6 kn (consistent)"],
      ["SAR confirmation", "no pass"],
    ],
    events: [
      { t: og0, kind: "ais", text: "Last AIS message before the gap" },
      { t: og1, kind: "ais", text: "AIS resumed — position consistent with speed" },
    ],
    track: oTrack,
    trackReconstructed: false,
    sar: [],
    status: "Closed — DEFER, no further action",
  };
  ships.push({
    id: "aurora-bay", name: "AURORA BAY", mmsi: mmsiFor("MT"), imo: imo(), callsign: `9HA${digits(4)}`,
    flag: "MT", type: "cargo", length: 189, beam: 28, draught: 10.2, destination: "RU ULU",
    eta: (NOW + 22 * H), built: 2009, navStatus: "Under way using engine",
    risk: mkRisk({ proximity: 0.9, anchor: 0.85, behavior: 0.8, trap: 0.9 }, "anomaly", [
      "AIS was off for 1 h 30 min exactly in the BCS cable area.",
      "Sentinel-1 recorded an echo without AIS over the cable (dark vessel).",
      "Average speed during the gap was ~6 kn versus a typical 12 kn.",
      "Second AIS gap in 3 days.",
    ]),
    evidence: "DARK",
    incidents: [incident, old],
    stateAt: (t) => trackState(track, t),
  });
}

// ── C: MARIS K — fałszowanie pozycji, rejs wzdłuż C-Lion1 ────────
{
  // Rejs równoległy do C-Lion1 (0,9 km od kabla, ±10 km) w części kabla najbliższej Gotlandii.
  const along = parallelSection(asset("clion1"), toLL([19.415, 57.21]), 10, 0.9);
  const route = makeRoute([
    ...([[23.8, 59.6], [22.5, 59.4], [21.3, 59.0], [20.2, 58.2]] as LonLat[]).map(toLL),
    ...along,
    ...([[17.8, 56.2], [16.6, 55.75], [15.5, 55.55], [14.45, 55.25], [13.2, 54.85]] as LonLat[]).map(toLL),
  ]);
  const c0 = NOW - 160 * MIN;
  const c1 = NOW - 90 * MIN;
  const speed = (t: number) => (t >= c0 && t <= c1 ? 7.8 + wobble(t, 0.3, 4 * MIN) : 11.5 + wobble(t, 0.2));
  const track = buildTrack({
    route, t0: T0, t1: T1, speed,
    ref: { t: c0, d: routeDistOf(route, along[0]) + 1 },
    spoof: (t) => ramp(t, c0, c1), spoofBrg: 285, spoofKm: 8.6,
  });
  const st1 = trackState(track, PASS1.t);
  const delta = distKm([st1.lat, st1.lon], [st1.aLat, st1.aLon]);
  const alongNm = distNm(track, c0, c1);
  const incident: Incident = {
    id: "INC-C-0440",
    shipId: "maris-k",
    type: "AIS_SPOOF",
    title: "Suspected AIS position spoofing",
    start: c0, end: c1, ongoing: false,
    assetIds: ["clion1"],
    severity: "high",
    evidence: "SPOOF",
    summary:
      `AIS placed the vessel somewhere other than the Sentinel-1 echo: the echo was ${f1(delta)} km away, right next to the C-Lion1 cable. The reconstruction shows the vessel sailing along the cable at reduced speed for ~70 min.`,
    metrics: [
      ["AIS ↔ SAR offset", `${f1(delta)} km`],
      ["Distance along cable", `${f1(alongNm)} nm`],
      ["Speed (reconstruction)", "7.8 kn (typical 11.5)"],
      ["Min. distance to C-Lion1", m(minDistKm(track, "clion1", c0, c1))],
      ["Evidence level", "suspected position spoofing"],
    ],
    events: [
      { t: c0, kind: "ais", text: "AIS position starts to diverge from the reconstruction" },
      { t: c0 + 12 * MIN, kind: "cable", text: "Reconstruction: course parallel to C-Lion1, ~0.9 km from the cable" },
      { t: PASS1.t, kind: "sar", text: `Sentinel-1C (sample pass): echo ${f1(delta)} km from the AIS position` },
      { t: c1, kind: "ais", text: "AIS position consistent with vessel movement again" },
    ],
    track: slice(track, c0 - 25 * MIN, c1 + 20 * MIN),
    trackReconstructed: false,
    sar: [{ t: PASS1.t, sat: PASS1.sat, lat: st1.lat, lon: st1.lon, match: "spoof", aisLat: st1.aLat, aisLon: st1.aLon }],
    status: "Open — awaiting operator decision",
  };
  ships.push({
    id: "maris-k", name: "MARIS K", mmsi: mmsiFor("TG"), imo: imo(), callsign: `5VC${digits(3)}`,
    flag: "TG", type: "cargo", length: 142, beam: 21, draught: 8.1, destination: "TR IST",
    eta: (NOW + 11 * DAY), built: 1998, navStatus: "Under way using engine",
    risk: mkRisk({ proximity: 0.95, anchor: 0.8, behavior: 0.85, trap: 0.9 }, "anomaly", [
      "The AIS position was 8.6 km away from the Sentinel-1 radar echo.",
      "According to the echo and reconstruction, the vessel sailed along the C-Lion1 cable, ~0.9 km from it.",
      "Meanwhile its speed dropped from 11.5 to 7.8 kn.",
      "High-risk flag, vessel built in 1998.",
    ]),
    evidence: "SPOOF",
    incidents: [incident],
    stateAt: (t) => trackState(track, t),
  });
}

// ── D: AMBER LYNX — krążenie nad kablem SE-D 5 ───────────────────
{
  // Okrąg r = 1 km wokół punktu 0,3 km od kabla SE-D 5, tam gdzie kabel przecina tor Sund–Bornholm.
  const cable = asset("se-d-5");
  const laneR = makeRoute(([[12.85, 55.25], [13.3, 55.0], [14.45, 55.25]] as LonLat[]).map(toLL));
  const center = offsetLL(nearestOnParts(crossingOnRoute(laneR, cable).at, cable.parts).at, 90, 0.3);
  const circle: LL[] = [];
  for (let i = 0; i <= 24; i++) circle.push(offsetLL(center, 270 + (i * 360) / 24, 1.0));
  const head: LL[] = ([[12.85, 55.55], [12.85, 55.25]] as LonLat[]).map(toLL);
  const tail: LL[] = ([[14.45, 55.25], [15.5, 55.55], [16.6, 55.75], [17.8, 56.5], [19.3, 57.3]] as LonLat[]).map(toLL);
  const route = makeRoute([...head, ...circle, ...tail]);
  const l0 = NOW - 5 * H;
  const l1 = NOW - 3.5 * H;
  const speed = (t: number) => (t >= l0 && t <= l1 ? 2.3 + wobble(t, 0.3, 3 * MIN) : 10.8 + wobble(t, 0.2));
  const track = buildTrack({ route, t0: T0, t1: T1, speed, ref: { t: l0, d: route.cum[head.length] } });
  const incident: Incident = {
    id: "INC-D-0402",
    shipId: "amber-lynx",
    type: "LOITERING",
    title: "Loitering over the SE-D 5 cable",
    start: l0, end: l1, ongoing: false,
    assetIds: ["se-d-5"],
    severity: "medium",
    evidence: "AIS_ONLY",
    summary:
      "For 1.5 h the cargo ship circled at ~2 kn on a ~1 km radius loop crossing the SE-D 5 telecom cable (Sweden–Germany). The vessel reported no breakdown and there is no anchorage here.",
    metrics: [
      ["Loitering time", fmtDur(l1 - l0)],
      ["Avg. speed", "2.3 kn"],
      ["Radius", "~1 km"],
      ["Min. distance to SE-D 5", m(minDistKm(track, "se-d-5", l0, l1))],
    ],
    events: ([
      { t: l0, kind: "speed", text: "Slowed 10.8 → 2.3 kn and turned to port" },
      ...crossings(track, "se-d-5", l0, l1, 0.5).map((c) => ({ t: c.t, kind: "cable" as const, text: `Crossed SE-D 5 (distance ${m(c.km)})` })),
      { t: l1, kind: "speed", text: "Left the loop, back on the lane (10.8 kn)" },
    ] as IncidentEvent[]).sort((x, y) => x.t - y.t),
    track: slice(track, l0 - 20 * MIN, l1 + 20 * MIN),
    trackReconstructed: false,
    sar: [],
    status: "Open — DEFER (monitor)",
  };
  ships.push({
    id: "amber-lynx", name: "AMBER LYNX", mmsi: mmsiFor("KM"), imo: imo(), callsign: `D6A${digits(4)}`,
    flag: "KM", type: "cargo", length: 118, beam: 17, draught: 6.9, destination: "LV RIX",
    eta: (NOW + 30 * H), built: 2001, navStatus: "Under way using engine",
    risk: mkRisk({ proximity: 0.85, anchor: 0.7, behavior: 0.6, trap: 0.55 }, "anomaly", [
      "Loitered for 1.5 h over the SE-D 5 cable at ~2 kn.",
      "Reported no breakdown and did not send a “restricted in ability to manoeuvre” status.",
    ]),
    evidence: "AIS_ONLY",
    incidents: [incident],
    stateAt: (t) => trackState(track, t),
  });
}

// ── E: WŁA-117 — kuter trałujący nad SwePol (ryzyko przypadkowe) ─
{
  // Zygzak w poprzek kabla SwePol (oś wzdłuż kabla) w połowie odcinka z assets.json.
  const swepol = makeRoute(asset("swepol").parts[0]);
  const mid = pointAt(swepol, swepol.len / 2);
  const route = zigzag([mid.p[1], mid.p[0]], mid.brg, 10, 1.1, 4.2);
  const e0 = NOW - 3 * H;
  const kn = 3.4;
  const st = laneState(route, 4, kn, 0, 1.3);
  const track: TrackPoint[] = [];
  for (let t = T0; t <= T1; t += 30_000) track.push(st(t));
  const n = crossings(track, "swepol", e0, NOW, 0.4).length;
  const incident: Incident = {
    id: "INC-E-0445",
    shipId: "wla-117",
    type: "FISHING",
    title: "Trawling over the SwePol cable",
    start: e0, end: NOW, ongoing: true,
    assetIds: ["swepol"],
    severity: "low",
    evidence: "AIS_ONLY",
    summary:
      "A bottom trawler is fishing in a zigzag across the SwePol Link cable. This is accidental risk (trawl snagging), not sabotage. Notifying the owner is advisable.",
    metrics: [
      ["Speed", "3–4 kn (trawling pattern)"],
      ["Cable crossings (3 h)", String(n)],
      ["Category", "accidental risk"],
    ],
    events: [
      { t: e0, kind: "info", text: "Entered the SwePol Link buffer zone (500 m)" },
      { t: NOW - 80 * MIN, kind: "info", text: `Fishing pattern: ${n} cable ${n === 1 ? "crossing" : "crossings"} in 3 h` },
    ],
    track: slice(track, e0 - 15 * MIN, NOW),
    trackReconstructed: false,
    sar: [],
    status: "Ongoing — contacting the owner suggested",
  };
  ships.push({
    id: "wla-117", name: "WŁA-117", mmsi: mmsiFor("PL"), imo: "—", callsign: `SP${digits(4)}`,
    flag: "PL", type: "fishing", length: 24, beam: 7, draught: 3.1, destination: "PL WLA",
    eta: (NOW + 14 * H), built: 1987, navStatus: "Engaged in fishing (trawl)",
    risk: mkRisk({ proximity: 0.9, anchor: 0.9, behavior: 0.08, trap: 0.9 }, "accidental", [
      "Trawler inside the SwePol cable buffer zone.",
      "Behaviour typical of fishing (zigzag at 3–4 kn), so no anomaly.",
      "Accidental risk: bottom trawl snagging.",
    ]),
    evidence: "AIS_ONLY",
    incidents: [incident],
    stateAt: (t) => st(t),
  });
}

// ── F: KORAL STAR — obecnie normalnie, incydent 4 dni temu ───────
{
  const lane = ROUTE.MAIN;
  const s0 = routeDistOf(lane, toLL([18.9, 57.05]));
  const st = laneState(lane, s0, 12.4, 1.2, 2.2);

  // Rejs na zachód równolegle do NordBalt (0,6 km od kabla, ±14 km).
  const along = parallelSection(asset("nordbalt"), toLL([19.65, 55.75]), 14, 0.6, toLL([16.6, 55.75]));
  const oRoute = makeRoute([
    ...([[21.0, 55.75], [20.4, 55.86]] as LonLat[]).map(toLL),
    ...along,
    ...([[18.2, 55.85], [16.6, 55.75]] as LonLat[]).map(toLL),
  ]);
  const ob = NOW - 4 * DAY - 2 * H;
  const d0 = ob + 30 * MIN;
  const d1 = d0 + 2.6 * H;
  const speed = (t: number) => (t >= d0 && t <= d1 ? 5.6 + wobble(t, 0.3, 4 * MIN) : 11 + wobble(t, 0.2));
  const oTrack = buildTrack({
    route: oRoute, t0: ob, t1: d1 + 35 * MIN, speed,
    ref: { t: d0, d: routeDistOf(oRoute, along[0]) },
  });
  const old: Incident = {
    id: "INC-F-0377",
    shipId: "koral-star",
    type: "ANCHOR_DRAG",
    title: "Passage along NordBalt at reduced speed",
    start: d0, end: d1, ongoing: false,
    assetIds: ["nordbalt"],
    severity: "medium",
    evidence: "AIS_ONLY",
    summary:
      "The tanker sailed along the NordBalt cable for 2.6 h at 5.6 kn. It was reported to MRCC. The cable operator confirmed the cable is operating normally.",
    metrics: [
      ["Duration", fmtDur(d1 - d0)],
      ["Distance along cable", `${f1(distNm(oTrack, d0, d1))} nm`],
      ["Min. distance to NordBalt", m(minDistKm(oTrack, "nordbalt", d0, d1))],
      ["Outcome", "cable intact"],
    ],
    events: [
      { t: d0, kind: "speed", text: "Speed drop 11 → 5.6 kn" },
      { t: d0 + 70 * MIN, kind: "cable", text: "Course parallel to NordBalt, < 1 km from the cable" },
      { t: d1, kind: "speed", text: "Back to 11 kn" },
    ],
    track: oTrack,
    trackReconstructed: false,
    sar: [],
    status: "Closed — DISPATCH, reported to MRCC",
  };
  const fwd = laneFwdAtNow(lane, s0);
  ships.push({
    id: "koral-star", name: "KORAL STAR", mmsi: mmsiFor("PA"), imo: imo(), callsign: `3E${letters(2)}${digits(1)}`,
    flag: "PA", type: "tanker", length: 183, beam: 32, draught: 10.9, destination: fwd ? "RU ULU" : "DE KEL",
    eta: (NOW + 19 * H), built: 2004, navStatus: "Under way using engine",
    risk: mkRisk({ proximity: 0.15, anchor: 0.4, behavior: 0.05, trap: 0.9 }, "normal", [
      "Now sailing normally along the lane at typical speed.",
      "History: NordBalt incident 4 days ago (closed).",
    ]),
    evidence: "AIS_ONLY",
    incidents: [old],
    stateAt: st,
  });
}

// ═════════════════════════════════════════════════════════════════
// Ruch tła — statki na torach wodnych, kutry, kotwicowisko
// ═════════════════════════════════════════════════════════════════
const LANE_FLEET: [string, number, "mix" | "ferry"][] = [
  ["MAIN", 16, "mix"], ["GDANSK", 5, "mix"], ["GDANSK_N", 3, "mix"], ["KLAIPEDA", 3, "mix"],
  ["RIGA", 4, "mix"], ["STOCKHOLM", 3, "mix"], ["STOCKHOLM_S", 2, "mix"], ["HEL_TAL", 3, "ferry"],
  ["BOTHNIA", 3, "mix"], ["SWINO", 3, "mix"], ["ROSTOCK", 3, "ferry"], ["ORESUND", 4, "mix"],
];

function normalRisk(): Risk {
  return mkRisk(
    { proximity: rand(0.03, 0.35), anchor: rand(0.2, 0.8), behavior: rand(0.02, 0.08), trap: rand(0.6, 1) },
    "normal",
    ["Sailing along the lane at typical speed.", "No AIS gaps or SAR mismatches."],
  );
}

let idSeq = 0;
for (const [lane, count, kind] of LANE_FLEET) {
  const route = ROUTE[lane];
  for (let i = 0; i < count; i++) {
    const type: ShipType = kind === "ferry" ? "passenger" : (pick(["cargo", "cargo", "cargo", "tanker", "tanker", "other"]) as ShipType);
    const kn = kind === "ferry" ? rand(17, 22) : type === "tanker" ? rand(10, 13) : rand(10, 14.5);
    const s0 = rand(0, 2 * route.len);
    const flag = pick(COMMON_FLAGS);
    const fwd = laneFwdAtNow(route, s0);
    const len = type === "passenger" ? Math.round(rand(170, 215)) : Math.round(rand(90, 250));
    ships.push({
      id: `v${++idSeq}`,
      name: shipName(),
      mmsi: mmsiFor(flag),
      imo: imo(),
      callsign: `${letters(2)}${digits(4)}`,
      flag,
      type,
      length: len,
      beam: Math.round(len / rand(6.2, 7.4)),
      draught: Math.round(rand(5.5, 12.5) * 10) / 10,
      destination: fwd ? LANES[lane].ports[1] : LANES[lane].ports[0],
      eta: (NOW + rand(2, 40) * H),
      built: Math.round(rand(1999, 2023)),
      navStatus: "Under way using engine",
      risk: normalRisk(),
      evidence: "AIS_ONLY",
      incidents: [],
      stateAt: laneState(route, s0, kn, rand(0.5, 1.8), rand(0, 6)),
    });
  }
}

// kutry
const FISH: [LonLat, number][] = [[[17.3, 55.3], 70], [[19.7, 55.25], 20], [[15.3, 55.65], 110], [[20.6, 57.0], 160], [[21.0, 58.3], 35]];
for (const [c, axis] of FISH) {
  const route = zigzag(c, axis, 8, rand(1.2, 2), rand(3, 5));
  const flag = pick(["PL", "PL", "DK", "SE", "LT", "EE"]);
  ships.push({
    id: `v${++idSeq}`,
    name: flag === "PL" ? `${pick(["ŁEB", "UST", "KOŁ", "DAR", "HEL", "JAS"])}-${Math.round(rand(10, 260))}` : `${shipName().split(" ")[1]} ${Math.round(rand(2, 99))}`,
    mmsi: mmsiFor(flag), imo: "—", callsign: `${letters(2)}${digits(3)}`, flag, type: "fishing",
    length: Math.round(rand(16, 32)), beam: Math.round(rand(5, 8)), draught: Math.round(rand(2.5, 4) * 10) / 10,
    destination: "—", eta: null, built: Math.round(rand(1979, 2012)), navStatus: "Engaged in fishing (trawl)",
    risk: mkRisk({ proximity: rand(0.05, 0.3), anchor: rand(0.3, 0.9), behavior: 0.05, trap: rand(0.6, 1) }, "normal", [
      "Fishing vessel on the fishing ground, away from infrastructure.",
    ]),
    evidence: "AIS_ONLY", incidents: [],
    stateAt: laneState(route, rand(0, route.len * 2), rand(2.8, 4), 0, rand(0, 6)),
  });
}

// kotwicowiska w Zatoce Gdańskiej (pułapka): pozycje w środku prawdziwych poligonów z traps.geojson
const GDANSK_BAY = { lat: [54.3, 54.9], lon: [18.3, 19.4] };
const BAY_ANCHORAGES = TRAPS.filter(
  (t) => t.type === "anchorage" && t.bbox[0] >= GDANSK_BAY.lat[0] && t.bbox[2] <= GDANSK_BAY.lat[1] && t.bbox[1] >= GDANSK_BAY.lon[0] && t.bbox[3] <= GDANSK_BAY.lon[1],
).sort((a, b) => b.props.area_km2 - a.props.area_km2);
if (!BAY_ANCHORAGES.length) throw new Error("traps.geojson: brak kotwicowisk w Zatoce Gdańskiej (uruchom fetch_traps.py)");
/** Punkty w środku poligonu na siatce, od najbardziej oddalonego od brzegu (deterministycznie, bez RNG). */
function interiorPoints(t: Trap, n: number): LL[] {
  const ring = t.polys[0][0];
  const cand: { p: LL; d: number }[] = [];
  for (let i = 1; i < 12; i++)
    for (let j = 1; j < 12; j++) {
      const p: LL = [t.bbox[0] + ((t.bbox[2] - t.bbox[0]) * i) / 12, t.bbox[1] + ((t.bbox[3] - t.bbox[1]) * j) / 12];
      if (pointInPoly(p, ring)) cand.push({ p, d: nearestOnLine(p, ring).km });
    }
  cand.sort((a, b) => b.d - a.d);
  const out: LL[] = [];
  for (const c of cand) if (out.length < n && out.every((q) => distKm(q, c.p) > 0.35)) out.push(c.p);
  return out;
}
const ANCHOR_SPOTS: LL[] = BAY_ANCHORAGES.flatMap((t) => interiorPoints(t, 2)).slice(0, 3);
for (const p of ANCHOR_SPOTS) {
  const flag = pick(COMMON_FLAGS);
  const type = pick(["cargo", "tanker"]) as ShipType;
  ships.push({
    id: `v${++idSeq}`, name: shipName(), mmsi: mmsiFor(flag), imo: imo(), callsign: `${letters(2)}${digits(4)}`,
    flag, type, length: Math.round(rand(140, 240)), beam: Math.round(rand(22, 36)), draught: Math.round(rand(8, 13) * 10) / 10,
    destination: "PL GDY", eta: (NOW + rand(6, 30) * H), built: Math.round(rand(2000, 2020)),
    navStatus: "At anchor",
    // kategoria i wymiar trap_distance liczą się niżej z traps.geojson
    risk: mkRisk({ proximity: 0.6, anchor: 0.9, behavior: 0.4, trap: 0 }, "normal", ["At anchor (AIS status)."]),
    evidence: "AIS_ONLY", incidents: [],
    stateAt: anchoredState(p, rand(180, 260), rand(0, 6)),
  });
}
/** Te statki muszą wylądować w pułapce (sprawdzane niżej). */
const EXPECT_TRAP = new Set(ships.slice(-ANCHOR_SPOTS.length).map((s) => s.id));

// ═════════════════════════════════════════════════════════════════
// Pułapki z traps.geojson: wymiar trap_distance i kategoria „pułapka”
// ═════════════════════════════════════════════════════════════════
const TRAP_CFG = CONFIG.traps;

const trapSrc = (t: Trap) => t.source.split(":")[0].split(" (")[0];
/** Statki, którym scenariusz przypisał określony wynik względem pułapek (sprawdzane po policzeniu z danych). */
const EXPECT_FAR = new Set(["nordic-vega", "aurora-bay", "maris-k", "amber-lynx"]);
const trapNotes: string[] = [];
for (const s of ships) {
  const st = s.stateAt(NOW);
  const pos: LL = st.ais === "on" ? [st.aLat, st.aLon] : [st.kLat, st.kLon];
  const hit = nearestTrap(pos, TRAPS, TRAP_CFG.zeroing_types, 3 * TRAP_CFG.distance_scale_km);
  const km = hit?.km ?? Infinity;
  const dims = { ...s.risk.dims, trap: Math.min(1, km / TRAP_CFG.distance_scale_km) };
  const ctx = trapsAt(pos, TRAPS, TRAP_CFG.context_types);
  const ctxTxt = [...new Set(ctx.map((t) => TRAP_LABEL[t.type]))].join(", ");
  let category = s.risk.category;
  let reasons = s.risk.reasons;
  if (EXPECT_TRAP.has(s.id) && !(hit && km === 0)) throw new Error(`${s.name}: miał stać w pułapce, a pozycja jest poza traps.geojson`);
  if (hit && km === 0) {
    if (EXPECT_FAR.has(s.id)) throw new Error(`Scenariusz ${s.name}: pozycja leży w pułapce ${hit.trap.id} (${trapName(hit.trap)})`);
    category = "trap";
    reasons = [
      `Inside a normal-traffic zone: ${trapName(hit.trap)} (${trapSrc(hit.trap)}). Slow movement is normal here, so the score is zeroed.`,
      ...reasons.filter((r) => !/along the lane/i.test(r)),
    ];
  } else {
    if (hit) reasons.push(`Nearest normal-traffic zone: ${trapName(hit.trap)}, ${m(km)} (${trapSrc(hit.trap)}).`);
    else if (category === "anomaly")
      reasons.push(`No anchorage, port approach or wind farm within ${3 * TRAP_CFG.distance_scale_km} km, so there is no legitimate reason to stop.`);
    if (ctxTxt && category === "anomaly") reasons.push(`Position inside: ${ctxTxt} (OpenSeaMap). The lane does not explain slowing over a cable.`);
  }
  if (EXPECT_FAR.has(s.id) && dims.trap < 0.5)
    trapNotes.push(`${s.name}: pułapka ${m(km)} od pozycji (${hit ? trapName(hit.trap) : "—"}), trap_distance ${f1(dims.trap)}`);
  s.risk = { ...s.risk, dims, category, reasons, score: riskScore(dims, category === "trap") };
}
for (const n of trapNotes) console.warn(`[mock] UWAGA: ${n}`);

// ── detekcje SAR (dopasowanie echo ↔ AIS) ────────────────────────
for (const pass of SAR_PASSES) {
  for (const s of ships) {
    const st = s.stateAt(pass.t);
    if (!pointInPoly([st.lat, st.lon], pass.poly)) continue;
    const d = distKm([st.lat, st.lon], [st.aLat, st.aLon]);
    pass.detections.push({
      shipId: s.id, lat: st.lat, lon: st.lon,
      match: st.ais === "off" ? "dark" : d > 2 ? "spoof" : "ok",
      aisLat: st.aLat, aisLon: st.aLon,
    });
  }
}
// echo bez AIS niezwiązane z żadnym znanym statkiem (np. mała jednostka)
PASS1.detections.push({ shipId: null, lat: 57.62, lon: 20.31, match: "dark" });

// ═════════════════════════════════════════════════════════════════
// Zapis w formacie kontraktu (lib/data/contract.ts)
// ═════════════════════════════════════════════════════════════════
const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;

function row(p: ShipState): TrackRow {
  const base: [number, number, number, number, number, 0 | 1] = [
    Math.round(p.t / 1000), r5(p.lat), r5(p.lon), r2(p.sog), r1(p.cog), p.ais === "on" ? 1 : 0,
  ];
  const spoofed = Math.abs(p.aLat - p.lat) > 1e-5 || Math.abs(p.aLon - p.lon) > 1e-5;
  return spoofed ? [...base, r5(p.aLat), r5(p.aLon)] : base;
}

function sample(s: GenShip): TrackRow[] {
  const step = s.trackStep ?? (s.incidents.length ? 30_000 : 60_000);
  const out: TrackRow[] = [];
  for (let t = T0; t <= T1; t += step) out.push(row(s.stateAt(t)));
  return out;
}

/** Ograniczenia sensorów dla konkretnego statku (karta alertu: „Sensor Blind Spots”). */
function blindSpots(s: GenShip): string[] {
  const out = ["Satellites cannot see an anchor underwater: the score is based on the vessel’s behaviour at the surface."];
  const hits = SAR_PASSES.filter((p) => p.detections.some((d) => d.shipId === s.id));
  if (hits.length)
    out.push(`Sentinel-1 is a snapshot in time (${hits.map((p) => `${p.sat} ${new Date(p.t).toISOString().slice(11, 16)} UTC`).join(", ")}, sample pass), not tracking.`);
  const st = s.stateAt(NOW);
  const pos: LL = st.ais === "on" ? [st.aLat, st.aLon] : [st.kLat, st.kLon];
  // prawdziwy katalog CDSE (sar_passes.json): kiedy radar ostatnio widział to miejsce
  const real = lastPassOver(SAR_CATALOG, pos, NOW);
  if (real)
    out.push(
      `Last real Sentinel-1 pass over this position: ${real.sat} ${new Date(real.t).toISOString().slice(8, 10)}.${new Date(real.t).toISOString().slice(5, 7)} ${new Date(real.t).toISOString().slice(11, 16)} UTC, ${fmtDur(NOW - real.t)} before the snapshot (CDSE catalogue).`,
    );
  else if (!hits.length) out.push("No Sentinel-1 pass in the config/windows.json windows covered this position, so nothing confirms AIS independently.");
  // stan morza (Copernicus Marine, model dla obszaru)
  const sea = seaStateAt(SEA, pos, NOW);
  const hs = sea?.hsCell ?? sea?.hsP90 ?? null;
  if (sea && hs != null) {
    const what = sea.hsCell != null ? `Hs ≈ ${f1(hs)} m in the model grid cell` : `Hs ≈ ${f1(hs)} m (90th percentile for the area)`;
    out.push(
      hs > sea.sarThreshold
        ? `Waves: ${what} (Copernicus Marine). Above ${f1(sea.sarThreshold)} m radar loses small boats.`
        : `Waves: ${what} (Copernicus Marine). Conditions do not limit radar, but this is a model, not a measurement at the vessel.`,
    );
  } else out.push("No sea-state data for this position: sea_state.json only covers the config/windows.json windows.");
  out.push("No heading and no dense AIS: the “heading divergence” and “speed jitter” features were not computed.");
  if (s.incidents.some((i) => i.type === "AIS_GAP")) out.push("During the AIS gap the track is a reconstruction, not an observation.");
  if (s.type === "fishing") out.push("Small boats without AIS are invisible, and radar also loses them in waves.");
  return out;
}

const vessels: WireVessel[] = [];
const tracks: TracksFile["vessels"] = {};
for (const s of ships) {
  const st = s.stateAt(NOW);
  tracks[s.id] = sample(s);
  vessels.push({
    id: s.id, name: s.name, mmsi: s.mmsi, imo: s.imo === "—" ? null : s.imo, callsign: s.callsign, flag: s.flag,
    ship_type: s.type, length_m: s.length, beam_m: s.beam, draught_m: s.draught,
    destination: s.destination === "—" ? null : s.destination, eta_utc: s.eta == null ? null : iso(Math.round(s.eta / MIN) * MIN),
    built: s.built, nav_status: s.navStatus,
    position: {
      lat: r5(st.ais === "on" ? st.aLat : st.kLat), lon: r5(st.ais === "on" ? st.aLon : st.kLon),
      sog_kn: r2(st.sog), cog_deg: r1(st.cog), ais: st.ais, last_ais_utc: iso(st.ais === "on" ? NOW : st.kT),
    },
    risk: {
      score: Math.round(s.risk.score * 1e4) / 1e4,
      dims: { proximity: r2(s.risk.dims.proximity), anchor_reach: r2(s.risk.dims.anchor), behavior: r2(s.risk.dims.behavior), trap_distance: r2(s.risk.dims.trap) },
      category: s.risk.category, reasons: s.risk.reasons, features: s.risk.features,
    },
    evidence: s.evidence,
    blind_spots: blindSpots(s),
    incidents: s.incidents.map((i): WireIncident => ({
      id: i.id, type: i.type, title: i.title, start_utc: iso(i.start), end_utc: iso(i.end), ongoing: i.ongoing,
      asset_ids: i.assetIds, severity: i.severity, evidence: i.evidence, summary: i.summary, metrics: i.metrics,
      events: i.events.map((e) => ({ t_utc: iso(e.t), kind: e.kind, text: e.text })),
      track: i.track.map(row), track_reconstructed: i.trackReconstructed,
      sar: i.sar.map((h) => ({
        t_utc: iso(h.t), satellite: h.sat, lat: r5(h.lat), lon: r5(h.lon), match: h.match,
        ...(h.aisLat != null && h.aisLon != null ? { ais_lat: r5(h.aisLat), ais_lon: r5(h.aisLon) } : {}),
      })),
      status: i.status,
    })),
  });
}

const deck: AlertsDeckFile = {
  schema_version: SCHEMA_VERSION,
  snapshot_utc: iso(NOW),
  window_start_utc: iso(T0),
  synthetic: true,
  generator: "scripts/mock/build_mock.ts",
  scoring_config_version: CONFIG.version,
  vessels,
  sar_passes: SAR_PASSES.map((p) => ({
    id: p.id, t_utc: iso(p.t), satellite: p.sat, synthetic: p.synthetic,
    footprint: p.poly.map(([lat, lon]) => [lon, lat] as [number, number]),
    detections: p.detections.map((d) => ({
      vessel_id: d.shipId, lat: r5(d.lat), lon: r5(d.lon), match: d.match,
      ...(d.aisLat != null && d.aisLon != null ? { ais_lat: r5(d.aisLat), ais_lon: r5(d.aisLon) } : {}),
    })),
  })),
};
const tracksFile: TracksFile = {
  schema_version: SCHEMA_VERSION,
  snapshot_utc: iso(NOW),
  columns: ["t_unix_s", "lat", "lon", "sog_kn", "cog_deg", "ais_on", "ais_lat?", "ais_lon?"],
  vessels: tracks,
};

mkdirSync(path.join(DATA, "tracks"), { recursive: true });
// czytelny JSON, ale tablice liczb (punkty śladów, współrzędne) w jednej linii
const pretty = JSON.stringify(deck, null, 1).replace(/\[\s+([-\d.,\s]+?)\s+\]/g, (_m, inner: string) => `[${inner.replace(/\s+/g, "")}]`);
writeFileSync(path.join(DATA, "alerts_deck.json"), pretty + "\n");
writeFileSync(path.join(DATA, "tracks/snapshot.json"), JSON.stringify(tracksFile) + "\n");
const nAlerts = vessels.filter((v) => v.risk.score >= CONFIG.thresholds.alert).length;
console.log(
  `[mock] snapshot ${deck.snapshot_utc} · ${vessels.length} statków · ${nAlerts} z wynikiem ≥ ${CONFIG.thresholds.alert} · ` +
    `${Object.values(tracks).reduce((s, t) => s + t.length, 0)} punktów śladów · config ${CONFIG.version}`,
);
