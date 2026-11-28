/**
 * Kontekst otoczenia z prawdziwych danych, wspólny dla generatora (scripts/mock/build_mock.ts) i UI:
 *
 *   public/data/traps.geojson     pułapki (kotwicowiska, farmy wiatrowe, podejścia do portów, tory, TSS)
 *   public/data/sar_passes.json   prawdziwe przeloty Sentinel-1 z katalogu CDSE w oknach z config/windows.json
 *   public/data/sea_state.json    stan morza z Copernicus Marine w tych samych oknach
 *
 * Bez zależności od przeglądarki i Node: same obliczenia na danych z kontraktu (lib/data/contract.ts).
 */
import { distKm, nearestOnLine, pointInPoly, type LL } from "../geo";
import type { SarCatalogFile, SeaStateFile, TrapProps, TrapsFile, TrapType, WireWindow } from "./contract";

// ── pułapki ─────────────────────────────────────────────────────

export interface Trap {
  id: string;
  type: TrapType;
  name: string | null;
  source: string;
  quality: string;
  /** Wielokąty: każdy to lista pierścieni [zewnętrzny, ...dziury], punkty [lat, lon]. */
  polys: LL[][][];
  /** [latMin, lonMin, latMax, lonMax] */
  bbox: [number, number, number, number];
  props: TrapProps;
}

export function buildTraps(file: TrapsFile): Trap[] {
  return file.features.map((f) => {
    const raw = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    const polys = raw.map((rings) => rings.map((ring) => ring.map(([lon, lat]) => [lat, lon] as LL)));
    let bbox: Trap["bbox"] = [90, 180, -90, -180];
    for (const poly of polys)
      for (const [lat, lon] of poly[0])
        bbox = [Math.min(bbox[0], lat), Math.min(bbox[1], lon), Math.max(bbox[2], lat), Math.max(bbox[3], lon)];
    const p = f.properties;
    return { id: p.id, type: p.trap_type, name: p.name, source: p.source, quality: p.quality, polys, bbox, props: p };
  });
}

function inTrap(p: LL, t: Trap): boolean {
  const [a, b, c, d] = t.bbox;
  if (p[0] < a || p[0] > c || p[1] < b || p[1] > d) return false;
  return t.polys.some((rings) => pointInPoly(p, rings[0]) && !rings.slice(1).some((h) => pointInPoly(p, h)));
}

/** Przybliżona odległość punktu od prostokąta otaczającego (km); dolne ograniczenie odległości od pułapki. */
function bboxKm(p: LL, [a, b, c, d]: Trap["bbox"]): number {
  const lat = Math.max(a, Math.min(c, p[0]));
  const lon = Math.max(b, Math.min(d, p[1]));
  return distKm(p, [lat, lon]);
}

export interface TrapHit {
  trap: Trap;
  /** 0 = punkt w środku pułapki. */
  km: number;
}

/** Najbliższa pułapka jednego z podanych typów (km = 0, gdy punkt leży w środku). */
export function nearestTrap(p: LL, traps: Trap[], types: readonly TrapType[], maxKm = 50): TrapHit | null {
  let best: TrapHit | null = null;
  for (const t of traps) {
    if (!types.includes(t.type)) continue;
    const lb = bboxKm(p, t.bbox);
    if (lb > maxKm || (best && lb >= best.km)) continue;
    if (inTrap(p, t)) return { trap: t, km: 0 };
    for (const rings of t.polys) {
      const n = nearestOnLine(p, rings[0]);
      if (n.km <= maxKm && (!best || n.km < best.km)) best = { trap: t, km: n.km };
    }
  }
  return best;
}

/** Wszystkie pułapki podanych typów, w których leży punkt. */
export function trapsAt(p: LL, traps: Trap[], types: readonly TrapType[]): Trap[] {
  return traps.filter((t) => types.includes(t.type) && inTrap(p, t));
}

export const TRAP_LABEL: Record<TrapType, string> = {
  anchorage: "anchorage",
  wind_farm: "wind farm",
  platform: "platform safety zone",
  port_approach: "port approach",
  tss: "traffic separation scheme (TSS)",
  fairway: "fairway",
};

export const TRAP_COLOR: Record<TrapType, string> = {
  anchorage: "#facc15",
  wind_farm: "#34d399",
  platform: "#fb923c",
  port_approach: "#94a3b8",
  tss: "#c084fc",
  fairway: "#60a5fa",
};

export const trapName = (t: Trap) => (t.name ? `${t.name} ${TRAP_LABEL[t.type]}` : TRAP_LABEL[t.type]);

// ── przeloty Sentinel-1 (katalog CDSE) ──────────────────────────

/** Ile godzin przed snapshotem mapa pokazuje prawdziwe przeloty Sentinel-1 (starsze nie mówią nic o snapshocie). */
export const SAR_HISTORY_H = 48;

export interface Window {
  id: string;
  kind: "benchmark" | "demo";
  label: string;
  event: number | null;
  start: number;
  end: number;
  /** [lonMin, latMin, lonMax, latMax] */
  aoi: [number, number, number, number];
}

export interface CatalogPass {
  id: string;
  name: string;
  /** Początek akwizycji (ms). */
  t: number;
  /** Np. „Sentinel-1D”. */
  sat: string;
  orbit: string;
  relOrbit: number;
  /** Okna, w których scena się znalazła. */
  windowIds: string[];
  polys: LL[][];
  /** Największe pokrycie AOI spośród okien (0–1). */
  cover: number;
}

export interface SarCatalog {
  source: string;
  license: string;
  windows: Window[];
  passes: CatalogPass[];
}

/** ISO 8601 UTC; sea_state.json zapisuje godziny bez sekund („2026-11-28T12:00Z”). */
const ms = (iso: string) => Date.parse(/T\d\d:\d\dZ$/.test(iso) ? iso.replace(/Z$/, ":00Z") : iso);

export function windowFrom(w: WireWindow): Window {
  return { id: w.id, kind: w.kind, label: w.label, event: w.event_utc ? ms(w.event_utc) : null, start: ms(w.start_utc), end: ms(w.end_utc), aoi: w.aoi };
}

const satName = (platform: string) => platform.replace(/^SENTINEL-/i, "Sentinel-");

export function buildSarCatalog(file: SarCatalogFile): SarCatalog {
  const byId = new Map<string, CatalogPass>();
  for (const w of file.windows) {
    for (const p of w.passes) {
      const prev = byId.get(p.id);
      if (prev) {
        prev.windowIds.push(w.id);
        prev.cover = Math.max(prev.cover, p.aoi_cover_fraction);
        continue;
      }
      const raw = p.footprint.type === "Polygon" ? [p.footprint.coordinates] : p.footprint.coordinates;
      byId.set(p.id, {
        id: p.id, name: p.name, t: ms(p.start_utc), sat: satName(p.platform), orbit: p.orbit_direction, relOrbit: p.relative_orbit,
        windowIds: [w.id], polys: raw.map((rings) => rings[0].map(([lon, lat]) => [lat, lon] as LL)), cover: p.aoi_cover_fraction,
      });
    }
  }
  return {
    source: file.source, license: file.license, windows: file.windows.map(windowFrom),
    passes: [...byId.values()].sort((a, b) => a.t - b.t),
  };
}

/** Ostatni prawdziwy przelot Sentinel-1 nad punktem w oknie (t − maxAgeMs, t]. Domyślnie 72 h: starsze sceny nie mówią nic o snapshocie. */
export function lastPassOver(cat: SarCatalog, p: LL, t: number, maxAgeMs = 72 * 3_600_000): CatalogPass | null {
  let best: CatalogPass | null = null;
  for (const s of cat.passes) {
    if (s.t > t || s.t < t - maxAgeMs || (best && s.t <= best.t)) continue;
    if (s.polys.some((poly) => pointInPoly(p, poly))) best = s;
  }
  return best;
}

// ── stan morza (Copernicus Marine) ──────────────────────────────

export interface SeaStateAt {
  window: Window;
  /** Hs w najbliższej komórce siatki (m), gdy siatka jest z chwili bliskiej t; inaczej null. */
  hsCell: number | null;
  cellTime: number | null;
  /** 90. percentyl Hs w AOI okna w najbliższej godzinie szeregu (m). */
  hsP90: number | null;
  seriesTime: number | null;
  /** Próg z założeń: powyżej tej fali radar gubi małe łodzie. */
  sarThreshold: number;
  dataset: string;
}

const inAoi = (p: LL, [lonMin, latMin, lonMax, latMax]: Window["aoi"]) =>
  p[0] >= latMin && p[0] <= latMax && p[1] >= lonMin && p[1] <= lonMax;

/** Stan morza w punkcie i chwili, jeśli leżą w którymś oknie z sea_state.json (dane modelowe dla obszaru). */
export function seaStateAt(file: SeaStateFile, p: LL, t: number): SeaStateAt | null {
  const w = file.windows.find((w) => inAoi(p, w.aoi) && t >= ms(w.start_utc) && t <= ms(w.end_utc) + 3_600_000);
  if (!w) return null;
  let hsP90: number | null = null;
  let seriesTime: number | null = null;
  let bestDt = Infinity;
  for (const r of w.series) {
    const dt = Math.abs(ms(r.t) - t);
    if (dt < bestDt && r.hs_p90 != null) {
      bestDt = dt;
      hsP90 = r.hs_p90;
      seriesTime = ms(r.t);
    }
  }
  if (bestDt > 2 * 3_600_000) {
    hsP90 = null;
    seriesTime = null;
  }
  let hsCell: number | null = null;
  const cellTime = ms(w.grid.time_utc);
  if (Math.abs(cellTime - t) <= 3 * 3_600_000) {
    // najbliższa komórka morska w promieniu ~2 kroków siatki
    let best = Infinity;
    const lim = 2.5 * file.assumptions.grid_step_deg;
    w.grid.lat.forEach((la, i) =>
      w.grid.lon.forEach((lo, j) => {
        const v = w.grid.hs[i]?.[j];
        if (v == null || Math.abs(la - p[0]) > lim || Math.abs(lo - p[1]) > lim) return;
        const d = distKm(p, [la, lo]);
        if (d < best) {
          best = d;
          hsCell = v;
        }
      }),
    );
  }
  return {
    window: windowFrom(w), hsCell, cellTime: hsCell == null ? null : cellTime, hsP90, seriesTime,
    sarThreshold: file.assumptions.hs_sar_small_boat_m, dataset: w.dataset,
  };
}

// ── okna, audyt SAR, progi „martwych pól” ──────────────────────

/** Ile godzin od chwili na osi czasu może być przelot Sentinel-1, żeby liczył się jako fizyczny audyt pozycji. */
export const SAR_AUDIT_WINDOW_H = 3;

/**
 * Próg Hs (m), powyżej którego karta pokazuje „High sea state” w Sensor Blind Spots.
 * Ta sama wartość co sea_state.json → assumptions.hs_sar_small_boat_m; loader ostrzega, gdy się rozjadą.
 */
export const HIGH_SEA_STATE_HS_M = 2.0;

/** Etykiety okien w danych są częściowo po polsku (config/windows.json); UI pokazuje angielskie. */
const WINDOW_LABEL_EN: Record<string, string> = {
  demo_gulf_finland: "Snapshot demo: Gulf of Finland",
  demo_gulf_gdansk: "Snapshot demo: Gulf of Gdańsk (normal-traffic zones)",
};
export const windowLabel = (w: { id: string; label: string }) => WINDOW_LABEL_EN[w.id] ?? w.label;

/** Okna z config/windows.json, w których leży chwila t (i punkt p, jeśli podany). */
export function windowsAt(windows: Window[], t: number, p?: LL): Window[] {
  return windows.filter((w) => t >= w.start && t <= w.end && (!p || inAoi(p, w.aoi)));
}

/** Okna, które obejmują incydent: czas [start, end] nachodzi na okno, a ślad w oknie incydentu dotyka AOI. */
export function windowsForIncident(windows: Window[], inc: { start: number; end: number; track: { t: number; lat: number; lon: number }[] }): Window[] {
  const pts = inc.track.filter((p) => p.t >= inc.start && p.t <= inc.end);
  return windows.filter(
    (w) => inc.end >= w.start && inc.start <= w.end && (pts.length ? pts : inc.track).some((p) => inAoi([p.lat, p.lon], w.aoi)),
  );
}

export const satShort = (sat: string) => sat.replace(/^Sentinel-/, "S");
export const orbitLabel = (o: string) => o.toLowerCase();

/** Jeden przelot = kolejne sceny tej samej orbity (co ~25 s). */
export interface PassGroup {
  key: string;
  sat: string;
  t: number;
  orbit: string;
  scenes: CatalogPass[];
}

export function groupPasses(passes: CatalogPass[]): PassGroup[] {
  const out: PassGroup[] = [];
  for (const p of [...passes].sort((a, b) => a.t - b.t)) {
    const g = out.find((g) => g.sat === p.sat && g.orbit === p.orbit && Math.abs(g.scenes[g.scenes.length - 1].t - p.t) < 5 * 60_000);
    if (g) g.scenes.push(p);
    else out.push({ key: p.id, sat: p.sat, t: p.t, orbit: p.orbit, scenes: [p] });
  }
  return out;
}

/** Przeloty z okien o podanych id (bez duplikatów: scena może należeć do dwóch okien). */
export function passesInWindows(cat: SarCatalog, ids: readonly string[]): CatalogPass[] {
  return cat.passes.filter((p) => p.windowIds.some((id) => ids.includes(id)));
}

/** Najbliższy w czasie prawdziwy przelot Sentinel-1, którego scena obejmuje punkt, w oknie t ± halfMs. */
export function passNear(cat: SarCatalog, p: LL, t: number, halfMs = SAR_AUDIT_WINDOW_H * 3_600_000): CatalogPass | null {
  let best: CatalogPass | null = null;
  for (const s of cat.passes) {
    const dt = Math.abs(s.t - t);
    if (dt > halfMs || (best && dt >= Math.abs(best.t - t))) continue;
    if (s.polys.some((poly) => pointInPoly(p, poly))) best = s;
  }
  return best;
}

export interface SeaStateSummary {
  window: Window;
  dataset: string;
  /** Liczba godzin szeregu w przedziale. */
  hours: number;
  hsMeanAvg: number | null;
  hsP90Max: number | null;
  hsMax: number | null;
  /** Godziny, w których p90 Hs w AOI przekracza próg z założeń pliku. */
  hoursAbove: number;
  threshold: number;
}

/** Podsumowanie szeregu Hs okna w przedziale [from, to] (domyślnie całe okno). */
export function seaStateSummary(file: SeaStateFile, windowId: string, from?: number, to?: number): SeaStateSummary | null {
  const w = file.windows.find((w) => w.id === windowId);
  if (!w) return null;
  const a = from ?? ms(w.start_utc);
  const b = to ?? ms(w.end_utc);
  const rows = w.series.filter((r) => {
    const t = ms(r.t);
    return t >= a && t <= b;
  });
  const vals = (k: "hs_mean" | "hs_p90" | "hs_max") => rows.map((r) => r[k]).filter((v): v is number => v != null);
  const mean = vals("hs_mean");
  const p90 = vals("hs_p90");
  const mx = vals("hs_max");
  const thr = file.assumptions.hs_sar_small_boat_m;
  return {
    window: windowFrom(w), dataset: w.dataset, hours: rows.length,
    hsMeanAvg: mean.length ? mean.reduce((s, v) => s + v, 0) / mean.length : null,
    hsP90Max: p90.length ? Math.max(...p90) : null,
    hsMax: mx.length ? Math.max(...mx) : null,
    hoursAbove: p90.filter((v) => v > thr).length,
    threshold: thr,
  };
}

/** Komórki siatki Hs okna jako prostokąty [latMin, lonMin, latMax, lonMax] (krok liczony z osi, bo różni się między oknami). */
export function seaStateCells(file: SeaStateFile, windowId: string): { bounds: [number, number, number, number]; hs: number }[] {
  const w = file.windows.find((w) => w.id === windowId);
  if (!w) return [];
  const { lat, lon, hs } = w.grid;
  const step = (ax: number[]) => (ax.length > 1 ? Math.abs(ax[1] - ax[0]) : file.assumptions.grid_step_deg);
  const dLat = step(lat) / 2;
  const dLon = step(lon) / 2;
  const out: { bounds: [number, number, number, number]; hs: number }[] = [];
  lat.forEach((la, i) =>
    lon.forEach((lo, j) => {
      const v = hs[i]?.[j];
      if (v != null) out.push({ bounds: [la - dLat, lo - dLon, la + dLat, lo + dLon], hs: v });
    }),
  );
  return out;
}

export const seaStateGridTime = (file: SeaStateFile, windowId: string): number | null => {
  const w = file.windows.find((w) => w.id === windowId);
  return w ? ms(w.grid.time_utc) : null;
};

/** Krótki podpis źródła (pułapki, kable) do etykiet w UI. */
export function trapSourceShort(source: string): string {
  if (/^EMODnet/i.test(source)) return "EMODnet";
  if (/OpenStreetMap|OpenSeaMap/i.test(source)) return "OSM";
  if (/HELCOM/i.test(source)) return "HELCOM";
  if (/TeleGeography/i.test(source)) return "TeleGeography";
  return source;
}
