/**
 * Response Fit: czy wybrana jednostka zdąży i może działać przy alercie (zarys, sekcja 4.10).
 *
 * Czysta funkcja, bez Reacta i bez snapshotu. Wejście NIE zawiera Cable Risk Score: wynik naukowy
 * przychodzi zamrożony z Pythona, a Response Fit jest osobną, operacyjną liczbą obok niego
 * (test „fit does not change the score” w fit.test.ts).
 *
 * Fit 0–100 = czynnik czasu × wykonalność (0 albo 1).
 *   czynnik czasu: 1 przy ETA ≤ time_full_min, liniowo do 0 przy ETA ≥ time_zero_min;
 *   wykonalność: zasięg, limit stanu morza, praca w nocy.
 * Dystans po łuku wielkiego koła od najbliższej bazy (bez omijania lądu) — założenie, pokazywane w UI.
 */
import { distKm, type LL } from "../geo";
import { solarElevationDeg } from "./sun";
import type { Base, FitParams, UnitSpec } from "./units";

const KN_KMH = 1.852;

export interface FitInput {
  /** Pozycja alertu [lat, lon]. */
  pos: LL;
  /** Chwila alertu (ms) — w UI chwila snapshotu, nigdy zegar przeglądarki. */
  t: number;
  unit: UnitSpec;
  bases: Base[];
  /** Hs przy alercie (m) albo null, gdy żadne okno sea_state.json nie obejmuje pozycji i chwili. */
  hs: number | null;
  params: FitParams;
}

export interface FitResult {
  unitId: UnitSpec["id"];
  unitLabel: string;
  base: Base;
  distanceKm: number;
  /** Mobilizacja + przelot (min). */
  etaMin: number;
  feasible: boolean;
  /** Powody niewykonalności, np. „Hs 3.1 m > USV drone limit 2.0 m (assumed)”. */
  blockers: string[];
  /** Zastrzeżenia, które nie blokują (np. nieznany stan morza). */
  caveats: string[];
  night: boolean;
  sunElevationDeg: number;
  timeFactor: number;
  /** 0–100, zaokrąglone. */
  fit: number;
}

const f1 = (v: number) => v.toFixed(1);

export function timeFactor(etaMin: number, p: FitParams): number {
  const a = p.time_full_min.value;
  const b = p.time_zero_min.value;
  if (etaMin <= a) return 1;
  if (etaMin >= b) return 0;
  return (b - etaMin) / (b - a);
}

export function responseFit(inp: FitInput): FitResult {
  const { unit: u, params: p } = inp;
  if (!inp.bases.length) throw new Error("responseFit: no bases");
  let base = inp.bases[0];
  let dist = Infinity;
  for (const b of inp.bases) {
    const d = distKm(inp.pos, [b.lat, b.lon]);
    if (d < dist) {
      dist = d;
      base = b;
    }
  }
  const etaMin = u.mobilisation_min.value + (dist / (u.speed_kn.value * KN_KMH)) * 60;
  const sun = solarElevationDeg(inp.t, inp.pos[0], inp.pos[1]);
  const night = sun < p.night_sun_elevation_deg.value;

  const blockers: string[] = [];
  const caveats: string[] = [];
  if (dist > u.range_km.value)
    blockers.push(`Distance ${Math.round(dist)} km > ${u.label} range ${Math.round(u.range_km.value)} km (assumed)`);
  const lim = u.hs_limit_m.value;
  if (lim == null) caveats.push(`${u.label}: wave height not limiting; wind not checked (no wind data)`);
  else if (inp.hs == null) caveats.push(`Sea state unknown at alert: ${u.label} Hs limit ${f1(lim)} m (assumed) not checked`);
  else if (inp.hs > lim) blockers.push(`Hs ${f1(inp.hs)} m > ${u.label} limit ${f1(lim)} m (assumed)`);
  if (night && !u.night_capable.value) blockers.push(`Night at alert (sun ${Math.round(sun)}°): ${u.label} not night-capable (assumed)`);

  const feasible = blockers.length === 0;
  const tf = timeFactor(etaMin, p);
  return {
    unitId: u.id, unitLabel: u.label, base, distanceKm: dist, etaMin, feasible, blockers, caveats, night,
    sunElevationDeg: sun, timeFactor: tf, fit: Math.round(100 * tf * (feasible ? 1 : 0)),
  };
}

/** Najlepsza z wybranych jednostek: najpierw wykonalne, potem najwyższy Fit, potem najkrótsze ETA. */
export function bestFit(results: FitResult[]): FitResult | null {
  return (
    [...results].sort((a, b) => Number(b.feasible) - Number(a.feasible) || b.fit - a.fit || a.etaMin - b.etaMin)[0] ?? null
  );
}
