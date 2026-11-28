/**
 * Cable Cut Forensics: kto przeciął odcinek kabla w oknie awarii (zarys, sekcja 4.11).
 *
 * Tu jest wyłącznie geometria (bufor wokół odcinka, wejście/wyjście, dystans w buforze).
 * Wynik (Cable Risk Score) NIE jest tu liczony: ranking bierze gotowe epizody z pipeline'u (rank.ts).
 *
 * Nagrany AIS jest rzadki (raport co kilka–kilkanaście minut), więc między kolejnymi raportami
 * (przerwa ≤ maxGapMs) próbkujemy odcinek co ~SAMPLE_KM: statek, który przeskoczył bufor bez raportu
 * w środku, też jest znaleziony, a przecięcie ma flagę `interpolated`.
 */
import { distKm, nearestOnLine, type LL } from "../geo";

const RAD = Math.PI / 180;
const SAMPLE_KM = 0.5;

export interface TrackLike {
  t: number;
  lat: number;
  lon: number;
  sog: number;
}

/** Odcinek obiektu: część trasy (indeks w Asset.parts, null = cały obiekt) i zakres km wzdłuż tej części. */
export interface Segment {
  part: number | null;
  fromKm: number;
  toKm: number;
}

export function lineLengthKm(line: LL[]): number {
  let s = 0;
  for (let i = 1; i < line.length; i++) s += distKm(line[i - 1], line[i]);
  return s;
}

/** Wycinek linii między fromKm a toKm (km mierzone od pierwszego punktu linii). */
export function sliceLine(line: LL[], fromKm: number, toKm: number): LL[] {
  const a = Math.max(0, Math.min(fromKm, toKm));
  const b = Math.max(fromKm, toKm);
  const out: LL[] = [];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1];
    const q = line[i];
    const d = distKm(p, q);
    const s0 = acc;
    const s1 = acc + d;
    acc = s1;
    if (s1 < a || s0 > b || d === 0) continue;
    const at = (s: number): LL => {
      const f = Math.max(0, Math.min(1, (s - s0) / d));
      return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    };
    if (!out.length) out.push(at(Math.max(a, s0)));
    out.push(at(Math.min(b, s1)));
  }
  return out.length >= 2 ? out : [];
}

/** Linie odcinka do testu bufora. part = null → wszystkie części obiektu w całości. */
export function segmentLines(parts: LL[][], seg: Segment): LL[][] {
  if (seg.part == null) return parts.filter((l) => l.length >= 2);
  const line = parts[seg.part];
  if (!line) return [];
  const s = sliceLine(line, seg.fromKm, seg.toKm);
  return s.length ? [s] : [];
}

/** Rzut punktu na linię: km od początku linii i odległość od niej. */
export function kmAlong(line: LL[], p: LL): { km: number; offKm: number } {
  const n = nearestOnLine(p, line);
  let km = 0;
  for (let i = 1; i <= n.seg; i++) km += distKm(line[i - 1], line[i]);
  km += n.f * distKm(line[n.seg], line[n.seg + 1] ?? line[n.seg]);
  return { km, offKm: n.km };
}

interface BBox {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

function bboxOf(lines: LL[][], bufferKm: number): BBox {
  let b: BBox = { latMin: 90, latMax: -90, lonMin: 180, lonMax: -180 };
  for (const l of lines)
    for (const [la, lo] of l) b = { latMin: Math.min(b.latMin, la), latMax: Math.max(b.latMax, la), lonMin: Math.min(b.lonMin, lo), lonMax: Math.max(b.lonMax, lo) };
  const dLat = bufferKm / 110.57;
  const dLon = bufferKm / (111.32 * Math.cos(((b.latMin + b.latMax) / 2) * RAD));
  return { latMin: b.latMin - dLat, latMax: b.latMax + dLat, lonMin: b.lonMin - dLon, lonMax: b.lonMax + dLon };
}

const inBox = (b: BBox, la: number, lo: number) => la >= b.latMin && la <= b.latMax && lo >= b.lonMin && lo <= b.lonMax;
const segHitsBox = (b: BBox, p: TrackLike, q: TrackLike) =>
  !(Math.max(p.lat, q.lat) < b.latMin || Math.min(p.lat, q.lat) > b.latMax || Math.max(p.lon, q.lon) < b.lonMin || Math.min(p.lon, q.lon) > b.lonMax);

/**
 * Indeks siatkowy odcinków linii (komórka CELL_DEG): odległość liczona tylko do odcinków z sąsiednich komórek.
 * Zwraca odległość (km) do najbliższego odcinka albo Infinity, gdy w promieniu bufora nie ma żadnego.
 */
const CELL_DEG = 0.1;
function lineIndex(lines: LL[][], bufferKm: number): (p: LL) => number {
  const cells = new Map<string, [LL, LL][]>();
  const key = (i: number, j: number) => `${i}:${j}`;
  for (const l of lines)
    for (let k = 1; k < l.length; k++) {
      const a = l[k - 1];
      const b = l[k];
      const i0 = Math.floor(Math.min(a[0], b[0]) / CELL_DEG);
      const i1 = Math.floor(Math.max(a[0], b[0]) / CELL_DEG);
      const j0 = Math.floor(Math.min(a[1], b[1]) / CELL_DEG);
      const j1 = Math.floor(Math.max(a[1], b[1]) / CELL_DEG);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const c = cells.get(key(i, j));
          if (c) c.push([a, b]);
          else cells.set(key(i, j), [[a, b]]);
        }
    }
  return (p) => {
    const ri = Math.ceil(bufferKm / 110.57 / CELL_DEG);
    const rj = Math.ceil(bufferKm / (111.32 * Math.cos(p[0] * RAD)) / CELL_DEG);
    const ci = Math.floor(p[0] / CELL_DEG);
    const cj = Math.floor(p[1] / CELL_DEG);
    let m = Infinity;
    for (let i = ci - ri; i <= ci + ri; i++)
      for (let j = cj - rj; j <= cj + rj; j++)
        for (const seg of cells.get(key(i, j)) ?? []) m = Math.min(m, nearestOnLine(p, seg).km);
    return m;
  };
}

export interface Crossing {
  /** Pierwsza i ostatnia chwila w buforze (ms). */
  entry: number;
  exit: number;
  /** Dystans przebyty w buforze (km), geometria śladu, nie cecha scoringu. */
  inBufferKm: number;
  /** Najmniejsza odległość od odcinka (km). */
  minDistKm: number;
  /** Raporty śladu w buforze (0 = przecięcie wyłącznie z interpolacji między raportami). */
  reports: number;
  /** true = część przecięcia leży między raportami (rzadki AIS albo trasa odtworzona). */
  interpolated: boolean;
  /** Pozycja najbliższego podejścia. */
  closest: LL;
  closestT: number;
}

export interface CrossingOptions {
  /** Szerokość bufora (km) — scoring_config.episode.buffer_m / 1000. */
  bufferKm: number;
  from: number;
  to: number;
  /** Przerwa między raportami, powyżej której nie interpolujemy (scoring_config.episode.max_gap_s). */
  maxGapMs: number;
}

interface Sample {
  t: number;
  ll: LL;
  d: number;
  real: boolean;
}

/** Wszystkie przecięcia bufora odcinka przez ślad w oknie [from, to]. */
export function findCrossings(track: TrackLike[], lines: LL[][], o: CrossingOptions): Crossing[] {
  if (!lines.length || track.length === 0) return [];
  const box = bboxOf(lines, o.bufferKm);
  const dist = lineIndex(lines, o.bufferKm);
  const samples: Sample[] = [];
  const push = (t: number, ll: LL, real: boolean) => {
    if (t < o.from || t > o.to) return;
    if (!inBox(box, ll[0], ll[1])) {
      samples.push({ t, ll, d: Infinity, real });
      return;
    }
    samples.push({ t, ll, d: dist(ll), real });
  };
  for (let i = 0; i < track.length; i++) {
    const p = track[i];
    push(p.t, [p.lat, p.lon], true);
    const q = track[i + 1];
    if (!q || q.t - p.t > o.maxGapMs || q.t < o.from || p.t > o.to || !segHitsBox(box, p, q)) continue;
    const km = distKm([p.lat, p.lon], [q.lat, q.lon]);
    const k = Math.floor(km / SAMPLE_KM);
    for (let j = 1; j <= k; j++) {
      const f = j / (k + 1);
      push(p.t + (q.t - p.t) * f, [p.lat + (q.lat - p.lat) * f, p.lon + (q.lon - p.lon) * f], false);
    }
  }

  const out: Crossing[] = [];
  let run: Sample[] = [];
  const flush = () => {
    if (run.length) {
      let km = 0;
      let best = run[0];
      for (let i = 0; i < run.length; i++) {
        if (i) km += distKm(run[i - 1].ll, run[i].ll);
        if (run[i].d < best.d) best = run[i];
      }
      const reports = run.filter((s) => s.real).length;
      out.push({
        entry: run[0].t, exit: run[run.length - 1].t, inBufferKm: km, minDistKm: best.d, reports,
        interpolated: run.some((s) => !s.real), closest: best.ll, closestT: best.t,
      });
    }
    run = [];
  };
  for (const s of samples) {
    const inside = s.d <= o.bufferKm;
    if (inside && run.length && s.t - run[run.length - 1].t > o.maxGapMs) flush();
    if (inside) run.push(s);
    else flush();
  }
  flush();
  return out;
}
