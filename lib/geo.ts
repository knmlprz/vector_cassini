/** Geometria na małą skalę (Bałtyk) — wystarczająco dokładna dla UI i danych przykładowych. */

export type LL = [number, number]; // [lat, lon] — kolejność Leafleta
export type LonLat = [number, number]; // [lon, lat] — kolejność GeoJSON

export const toLL = (p: LonLat): LL => [p[1], p[0]];

const RAD = Math.PI / 180;

export function distKm(a: LL, b: LL): number {
  const dLat = (b[0] - a[0]) * RAD;
  const dLon = (b[1] - a[1]) * RAD;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearingDeg(a: LL, b: LL): number {
  const y = Math.sin((b[1] - a[1]) * RAD) * Math.cos(b[0] * RAD);
  const x =
    Math.cos(a[0] * RAD) * Math.sin(b[0] * RAD) -
    Math.sin(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.cos((b[1] - a[1]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

export function offsetLL(p: LL, brg: number, km: number): LL {
  const b = brg * RAD;
  return [
    p[0] + (km * Math.cos(b)) / 110.57,
    p[1] + (km * Math.sin(b)) / (111.32 * Math.cos(p[0] * RAD)),
  ];
}

export interface Route {
  pts: LL[];
  cum: number[];
  brg: number[];
  len: number;
}

export function makeRoute(pts: LL[]): Route {
  const cum = [0];
  const brg: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + distKm(pts[i - 1], pts[i]));
    brg.push(bearingDeg(pts[i - 1], pts[i]));
  }
  return { pts, cum, brg, len: cum[cum.length - 1] };
}

export function pointAt(r: Route, d: number): { p: LL; brg: number } {
  if (d <= 0) return { p: r.pts[0], brg: r.brg[0] };
  if (d >= r.len) return { p: r.pts[r.pts.length - 1], brg: r.brg[r.brg.length - 1] };
  let lo = 0;
  let hi = r.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (r.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const f = (d - r.cum[lo]) / (r.cum[hi] - r.cum[lo] || 1);
  const a = r.pts[lo];
  const b = r.pts[hi];
  return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], brg: r.brg[lo] };
}

export interface Nearest {
  km: number;
  at: LL;
  seg: number;
  f: number;
}

export function nearestOnLine(p: LL, line: LL[]): Nearest {
  const kx = 111.32 * Math.cos(p[0] * RAD);
  const ky = 110.57;
  let best: Nearest = { km: Infinity, at: line[0], seg: 0, f: 0 };
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const ax = (a[1] - p[1]) * kx;
    const ay = (a[0] - p[0]) * ky;
    const dx = (b[1] - a[1]) * kx;
    const dy = (b[0] - a[0]) * ky;
    const l2 = dx * dx + dy * dy;
    const f = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const x = ax + dx * f;
    const y = ay + dy * f;
    const km = Math.hypot(x, y);
    if (km < best.km) {
      best = { km, at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], seg: i, f };
    }
  }
  return best;
}

/** Najbliższy punkt na obiekcie złożonym z kilku linii (np. kabel z odcinkami z różnych źródeł). */
export function nearestOnParts(p: LL, parts: LL[][]): Nearest & { part: number } {
  let best: Nearest & { part: number } = { km: Infinity, at: parts[0]?.[0] ?? p, seg: 0, f: 0, part: 0 };
  parts.forEach((line, part) => {
    if (line.length < 2) return;
    const n = nearestOnLine(p, line);
    if (n.km < best.km) best = { ...n, part };
  });
  return best;
}

export function routeDistOf(r: Route, p: LL): number {
  const n = nearestOnLine(p, r.pts);
  return r.cum[n.seg] + n.f * (r.cum[n.seg + 1] - r.cum[n.seg]);
}

export function pointInPoly(p: LL, poly: LL[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i];
    const [yj, xj] = poly[j];
    if (yi > p[0] !== yj > p[0] && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 59.8731 → 59°52,39′N */
export function fmtLat(v: number): string {
  return fmtDM(Math.abs(v)) + (v >= 0 ? "N" : "S");
}
export function fmtLon(v: number): string {
  return fmtDM(Math.abs(v)) + (v >= 0 ? "E" : "W");
}
function fmtDM(v: number): string {
  const d = Math.floor(v);
  const m = (v - d) * 60;
  return `${d}°${m.toFixed(2).replace(".", ",").padStart(5, "0")}′`;
}
