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
  bearingDeg, distKm, makeRoute, nearestOnParts, offsetLL, pointAt, pointInPoly, routeDistOf, toLL,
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
    poly: ([[17.3, 55.4], [19.9, 55.2], [21.2, 58.9], [18.4, 59.1]] as LonLat[]).map(toLL),
    detections: [],
  },
  {
    id: "S1D-IW-0105",
    t: NOW - 65 * MIN,
    sat: "Sentinel-1D",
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
    { t: a0, kind: "speed", text: "Spadek prędkości 11,2 → 6,3 kn bez zmiany kursu i bez powodu nawigacyjnego" },
    ...cross.map((c) => ({ t: c.t, kind: "cable" as const, text: `Przejście nad Estlink 2 przy ${f1(c.sog)} kn (odl. ${m(c.km)})` })),
    { t: PASS2.t, kind: "sar", text: "Sentinel-1D: echo radarowe zgodne z pozycją AIS" },
    { t: a1, kind: "speed", text: "Powrót do 10,6 kn — możliwe podniesienie kotwicy" },
  ] as IncidentEvent[]).sort((x, y) => x.t - y.t);
  const incident: Incident = {
    id: "INC-A-0412",
    shipId: "nordic-vega",
    type: "ANCHOR_DRAG",
    title: "Prawdopodobne ciągnięcie kotwicy",
    start: a0, end: a1, ongoing: false,
    assetIds: ["estlink2"],
    severity: "high",
    evidence: "RADAR_CONFIRMED",
    summary:
      "Tankowiec zwolnił o 44% bez zmiany kursu i bez powodu nawigacyjnego, przepłynął przy obniżonej prędkości nad Estlink 2 i płynął tak dalej przez ponad 3 h. Taki sam wzorzec miał incydent z grudnia 2024 r.",
    metrics: [
      ["Czas przy obniżonej prędkości", fmtDur(a1 - a0)],
      ["Dystans przy obniżonej prędkości", `${f1(distNm(track, a0, a1))} Mm`],
      ["Spadek prędkości", "−44% (11,2 → 6,3 kn)"],
      ["Min. odległość od Estlink 2", m(minDistKm(track, "estlink2", a0, a1))],
      ["Przecięte obiekty", "Estlink 2"],
      // EMODnet DTM (data/derived/dtm_gulf_finland.tif) w miejscu przecięcia: ok. 75 m
      ["Głębokość (EMODnet)", "ok. 75 m przy kablu · w zasięgu kotwicy"],
    ],
    events,
    track: inc,
    trackReconstructed: false,
    sar: [{ t: PASS2.t, sat: PASS2.sat, lat: st2.lat, lon: st2.lon, match: "ok" }],
    status: "Otwarty — czeka na decyzję operatora",
  };
  ships.push({
    id: "nordic-vega", name: "NORDIC VEGA", mmsi: mmsiFor("CK"), imo: imo(), callsign: `E5U${digits(4)}`,
    flag: "CK", type: "tanker", length: 228, beam: 32, draught: 11.8, destination: "EG PSD",
    eta: (NOW + 9 * DAY), built: 2006, navStatus: "W drodze (silnik)",
    risk: mkRisk({ proximity: 0.95, anchor: 0.9, behavior: 0.92, trap: 0.85 }, "anomaly", [
      "Spadek prędkości o 44% względem typowej dla tego statku i toru, trwał 3 h 24 min.",
      "Przy obniżonej prędkości przepłynął nad Estlink 2.",
      "Głębokość 62–84 m: kotwica na łańcuchu ~250 m sięga dna.",
      "Daleko od kotwicowisk, portów i farm wiatrowych, więc nie ma legalnego powodu postoju.",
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
    title: "Wyłączony AIS nad kablem BCS",
    start: g0, end: g1, ongoing: false,
    assetIds: ["bcs"],
    severity: "high",
    evidence: "DARK",
    summary:
      `Masowiec przestał nadawać AIS ${f1(preKm)} km przed kablem BCS East-West Interlink. W trakcie luki Sentinel-1 zarejestrował echo bez sygnału AIS tuż nad kablem. Po wznowieniu pozycja przesunęła się tylko o tyle, ile wynika z prędkości ~6 kn, a nie typowych 12 kn.`,
    metrics: [
      ["Długość luki AIS", fmtDur(g1 - g0)],
      ["Przesunięcie po wznowieniu", `${f1(jump)} km`],
      ["Śr. prędkość w luce", `${f1(avg)} kn (typowo 12,1)`],
      ["Echo SAR od kabla", m(echoKm)],
      ["Poziom dowodu", "ciemny statek (echo bez AIS)"],
      ["Głębokość (EMODnet)", "48–55 m · w zasięgu kotwicy"],
    ],
    events: [
      { t: g0, kind: "ais", text: "Ostatni komunikat AIS (12,1 kn, kurs 049°)" },
      { t: s0, kind: "speed", text: "Rekonstrukcja: zwolnienie do ~5 kn" },
      { t: PASS1.t, kind: "sar", text: `Sentinel-1C: echo bez AIS, ${m(echoKm)} od kabla BCS` },
      { t: g1, kind: "ais", text: `AIS wznowiony — pozycja ${f1(jump)} km dalej` },
    ],
    track: slice(track, g0 - 25 * MIN, g1 + 20 * MIN),
    trackReconstructed: false,
    sar: [{ t: PASS1.t, sat: PASS1.sat, lat: st1.lat, lon: st1.lon, match: "dark" }],
    status: "Otwarty — czeka na decyzję operatora",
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
    title: "Krótka luka AIS przy Balticconnector",
    start: og0, end: og1, ongoing: false,
    assetIds: ["balticconnector"],
    severity: "low",
    evidence: "AIS_ONLY",
    summary:
      "Luka AIS trwała 52 min. Prędkość przed luką i po niej jest spójna (~11,8 kn), a przesunięcie pozycji zgadza się z normalnym rejsem. Nie było przelotu Sentinel-1, który mógłby to potwierdzić.",
    metrics: [
      ["Długość luki AIS", "52 min"],
      ["Śr. prędkość w luce", "11,6 kn (zgodna)"],
      ["Potwierdzenie SAR", "brak przelotu"],
    ],
    events: [
      { t: og0, kind: "ais", text: "Ostatni komunikat AIS przed luką" },
      { t: og1, kind: "ais", text: "AIS wznowiony — pozycja spójna z prędkością" },
    ],
    track: oTrack,
    trackReconstructed: false,
    sar: [],
    status: "Zamknięty — DEFER, bez dalszych działań",
  };
  ships.push({
    id: "aurora-bay", name: "AURORA BAY", mmsi: mmsiFor("MT"), imo: imo(), callsign: `9HA${digits(4)}`,
    flag: "MT", type: "cargo", length: 189, beam: 28, draught: 10.2, destination: "RU ULU",
    eta: (NOW + 22 * H), built: 2009, navStatus: "W drodze (silnik)",
    risk: mkRisk({ proximity: 0.9, anchor: 0.85, behavior: 0.8, trap: 0.9 }, "anomaly", [
      "AIS był wyłączony przez 1 h 30 min dokładnie w rejonie kabla BCS.",
      "Sentinel-1 zarejestrował echo bez AIS nad kablem (ciemny statek).",
      "Średnia prędkość w luce wyniosła ~6 kn wobec typowych 12 kn.",
      "Druga luka AIS w ciągu 3 dni.",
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
    title: "Podejrzenie fałszowania pozycji AIS",
    start: c0, end: c1, ongoing: false,
    assetIds: ["clion1"],
    severity: "high",
    evidence: "SPOOF",
    summary:
      `AIS pokazywał statek w innym miejscu niż echo Sentinel-1: echo było ${f1(delta)} km dalej, tuż przy kablu C-Lion1. Rekonstrukcja wskazuje, że statek płynął wzdłuż kabla z obniżoną prędkością przez ~70 min.`,
    metrics: [
      ["Rozbieżność AIS ↔ SAR", `${f1(delta)} km`],
      ["Odcinek wzdłuż kabla", `${f1(alongNm)} Mm`],
      ["Prędkość (rekonstrukcja)", "7,8 kn (typowo 11,5)"],
      ["Min. odległość od C-Lion1", m(minDistKm(track, "clion1", c0, c1))],
      ["Poziom dowodu", "podejrzenie fałszowania pozycji"],
    ],
    events: [
      { t: c0, kind: "ais", text: "Pozycja AIS zaczyna odbiegać od rekonstrukcji" },
      { t: c0 + 12 * MIN, kind: "cable", text: "Rekonstrukcja: kurs równoległy do C-Lion1, ~0,9 km od kabla" },
      { t: PASS1.t, kind: "sar", text: `Sentinel-1C: echo ${f1(delta)} km od pozycji AIS` },
      { t: c1, kind: "ais", text: "Pozycja AIS ponownie zgodna z ruchem statku" },
    ],
    track: slice(track, c0 - 25 * MIN, c1 + 20 * MIN),
    trackReconstructed: false,
    sar: [{ t: PASS1.t, sat: PASS1.sat, lat: st1.lat, lon: st1.lon, match: "spoof", aisLat: st1.aLat, aisLon: st1.aLon }],
    status: "Otwarty — czeka na decyzję operatora",
  };
  ships.push({
    id: "maris-k", name: "MARIS K", mmsi: mmsiFor("TG"), imo: imo(), callsign: `5VC${digits(3)}`,
    flag: "TG", type: "cargo", length: 142, beam: 21, draught: 8.1, destination: "TR IST",
    eta: (NOW + 11 * DAY), built: 1998, navStatus: "W drodze (silnik)",
    risk: mkRisk({ proximity: 0.95, anchor: 0.8, behavior: 0.85, trap: 0.9 }, "anomaly", [
      "Pozycja z AIS różniła się o 8,6 km od echa radarowego Sentinel-1.",
      "Według echa i rekonstrukcji statek płynął wzdłuż kabla C-Lion1, ~0,9 km od niego.",
      "W tym czasie prędkość spadła z 11,5 do 7,8 kn.",
      "Bandera wysokiego ryzyka, statek zbudowany w 1998 r.",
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
    title: "Krążenie nad kablem SE-D 5",
    start: l0, end: l1, ongoing: false,
    assetIds: ["se-d-5"],
    severity: "medium",
    evidence: "AIS_ONLY",
    summary:
      "Drobnicowiec przez 1,5 h krążył z prędkością ~2 kn po okręgu o promieniu ~1 km, który przecina kabel telekomunikacyjny SE-D 5 (Szwecja–Niemcy). Statek nie zgłosił awarii, a w tym miejscu nie ma kotwicowiska.",
    metrics: [
      ["Czas krążenia", fmtDur(l1 - l0)],
      ["Śr. prędkość", "2,3 kn"],
      ["Promień", "~1 km"],
      ["Min. odległość od SE-D 5", m(minDistKm(track, "se-d-5", l0, l1))],
    ],
    events: ([
      { t: l0, kind: "speed", text: "Zwolnienie 10,8 → 2,3 kn i zmiana kursu w lewo" },
      ...crossings(track, "se-d-5", l0, l1, 0.5).map((c) => ({ t: c.t, kind: "cable" as const, text: `Przejście nad SE-D 5 (odl. ${m(c.km)})` })),
      { t: l1, kind: "speed", text: "Wyjście z okręgu, powrót na tor (10,8 kn)" },
    ] as IncidentEvent[]).sort((x, y) => x.t - y.t),
    track: slice(track, l0 - 20 * MIN, l1 + 20 * MIN),
    trackReconstructed: false,
    sar: [],
    status: "Otwarty — DEFER (monitoruj)",
  };
  ships.push({
    id: "amber-lynx", name: "AMBER LYNX", mmsi: mmsiFor("KM"), imo: imo(), callsign: `D6A${digits(4)}`,
    flag: "KM", type: "cargo", length: 118, beam: 17, draught: 6.9, destination: "LV RIX",
    eta: (NOW + 30 * H), built: 2001, navStatus: "W drodze (silnik)",
    risk: mkRisk({ proximity: 0.85, anchor: 0.7, behavior: 0.6, trap: 0.55 }, "anomaly", [
      "Krążył przez 1,5 h nad kablem SE-D 5 z prędkością ~2 kn.",
      "Nie zgłosił awarii ani nie wysłał statusu „ograniczona zdolność manewrowa”.",
      "W pobliżu tor wodny, co obniża wymiar „odległość od pułapek”.",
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
    title: "Trałowanie nad kablem SwePol",
    start: e0, end: NOW, ongoing: true,
    assetIds: ["swepol"],
    severity: "low",
    evidence: "AIS_ONLY",
    summary:
      "Kuter z włokiem dennym łowi zygzakiem w poprzek kabla SwePol Link. To ryzyko przypadkowe (zaczepienie włokiem), a nie sabotaż. Warto powiadomić armatora.",
    metrics: [
      ["Prędkość", "3–4 kn (wzór trałowania)"],
      ["Przejścia nad kablem (3 h)", String(n)],
      ["Kategoria", "ryzyko przypadkowe"],
    ],
    events: [
      { t: e0, kind: "info", text: "Wejście w strefę buforową SwePol Link (500 m)" },
      { t: NOW - 80 * MIN, kind: "info", text: `Wzorzec połowu: ${n} ${n === 1 ? "przejście" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "przejścia" : "przejść"} nad kablem w 3 h` },
    ],
    track: slice(track, e0 - 15 * MIN, NOW),
    trackReconstructed: false,
    sar: [],
    status: "W toku — sugerowany kontakt z armatorem",
  };
  ships.push({
    id: "wla-117", name: "WŁA-117", mmsi: mmsiFor("PL"), imo: "—", callsign: `SP${digits(4)}`,
    flag: "PL", type: "fishing", length: 24, beam: 7, draught: 3.1, destination: "PL WLA",
    eta: (NOW + 14 * H), built: 1987, navStatus: "Połów (włok)",
    risk: mkRisk({ proximity: 0.9, anchor: 0.9, behavior: 0.08, trap: 0.9 }, "accidental", [
      "Kuter trałujący w strefie buforowej kabla SwePol.",
      "Zachowanie typowe dla połowu (zygzak 3–4 kn), więc brak anomalii.",
      "Ryzyko przypadkowe: zaczepienie włokiem dennym.",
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
    title: "Rejs wzdłuż NordBalt przy obniżonej prędkości",
    start: d0, end: d1, ongoing: false,
    assetIds: ["nordbalt"],
    severity: "medium",
    evidence: "AIS_ONLY",
    summary:
      "Tankowiec płynął przez 2,6 h wzdłuż kabla NordBalt z prędkością 5,6 kn. Zgłoszono to do MRCC. Operator kabla potwierdził, że kabel działa bez zakłóceń.",
    metrics: [
      ["Czas", fmtDur(d1 - d0)],
      ["Dystans wzdłuż kabla", `${f1(distNm(oTrack, d0, d1))} Mm`],
      ["Min. odległość od NordBalt", m(minDistKm(oTrack, "nordbalt", d0, d1))],
      ["Skutek", "kabel sprawny"],
    ],
    events: [
      { t: d0, kind: "speed", text: "Spadek prędkości 11 → 5,6 kn" },
      { t: d0 + 70 * MIN, kind: "cable", text: "Kurs równoległy do NordBalt, < 1 km od kabla" },
      { t: d1, kind: "speed", text: "Powrót do 11 kn" },
    ],
    track: oTrack,
    trackReconstructed: false,
    sar: [],
    status: "Zamknięty — DISPATCH, zgłoszono do MRCC",
  };
  const fwd = laneFwdAtNow(lane, s0);
  ships.push({
    id: "koral-star", name: "KORAL STAR", mmsi: mmsiFor("PA"), imo: imo(), callsign: `3E${letters(2)}${digits(1)}`,
    flag: "PA", type: "tanker", length: 183, beam: 32, draught: 10.9, destination: fwd ? "RU ULU" : "DE KEL",
    eta: (NOW + 19 * H), built: 2004, navStatus: "W drodze (silnik)",
    risk: mkRisk({ proximity: 0.15, anchor: 0.4, behavior: 0.05, trap: 0.9 }, "normal", [
      "Teraz płynie normalnie torem wodnym, z typową prędkością.",
      "Historia: incydent przy NordBalt 4 dni temu (zamknięty).",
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
    ["Płynie torem wodnym z typową prędkością.", "Brak luk AIS i rozbieżności z SAR."],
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
      navStatus: "W drodze (silnik)",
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
    destination: "—", eta: null, built: Math.round(rand(1979, 2012)), navStatus: "Połów (włok)",
    risk: mkRisk({ proximity: rand(0.05, 0.3), anchor: rand(0.3, 0.9), behavior: 0.05, trap: rand(0.6, 1) }, "normal", [
      "Kuter na łowisku, z dala od infrastruktury.",
    ]),
    evidence: "AIS_ONLY", incidents: [],
    stateAt: laneState(route, rand(0, route.len * 2), rand(2.8, 4), 0, rand(0, 6)),
  });
}

// kotwicowisko Gdańsk (pułapka)
for (const p of [[18.9, 54.52], [18.84, 54.565], [18.97, 54.5]] as LonLat[]) {
  const flag = pick(COMMON_FLAGS);
  const type = pick(["cargo", "tanker"]) as ShipType;
  ships.push({
    id: `v${++idSeq}`, name: shipName(), mmsi: mmsiFor(flag), imo: imo(), callsign: `${letters(2)}${digits(4)}`,
    flag, type, length: Math.round(rand(140, 240)), beam: Math.round(rand(22, 36)), draught: Math.round(rand(8, 13) * 10) / 10,
    destination: "PL GDN", eta: (NOW + rand(6, 30) * H), built: Math.round(rand(2000, 2020)),
    navStatus: "Na kotwicy",
    risk: mkRisk({ proximity: 0.6, anchor: 0.9, behavior: 0.4, trap: 0 }, "trap", [
      "Stoi na wyznaczonym kotwicowisku Gdańsk. To pułapka: legalny postój, więc wynik wyzerowany.",
    ]),
    evidence: "AIS_ONLY", incidents: [],
    stateAt: anchoredState(toLL(p), rand(180, 260), rand(0, 6)),
  });
}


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
  const out = ["Satelita nie widzi kotwicy pod wodą: wynik opiera się na zachowaniu statku na powierzchni."];
  const hits = SAR_PASSES.filter((p) => p.detections.some((d) => d.shipId === s.id));
  if (hits.length)
    out.push(`Sentinel-1 to zdjęcie chwili (${hits.map((p) => `${p.sat} ${new Date(p.t).toISOString().slice(11, 16)} UTC`).join(", ")}), a nie śledzenie.`);
  else out.push("W oknie snapshotu nie było przelotu Sentinel-1 nad statkiem, więc nic nie potwierdza AIS niezależnie.");
  out.push("Brak kursu dziobu i gęstego AIS: cechy „rozjazd kursu” i „wahania prędkości” niepoliczone.");
  if (s.incidents.some((i) => i.type === "AIS_GAP")) out.push("W czasie luki AIS trasa jest rekonstrukcją, a nie obserwacją.");
  if (s.type === "fishing") out.push("Małe kutry bez AIS są niewidoczne, a przy fali gubi je też radar.");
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
    id: p.id, t_utc: iso(p.t), satellite: p.sat,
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
