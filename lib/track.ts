import type { TrackRow } from "./data/contract";
import type { Ship, ShipState, TrackPoint } from "./types";

/**
 * Dekoduje punkty śladu z pliku. Ostatnią znaną pozycję AIS (kLat/kLon/kT) liczymy tutaj,
 * żeby nie trzymać jej w pliku: to pozycja z ostatniego punktu, w którym statek nadawał.
 */
export function decodeTrack(rows: TrackRow[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  let known: { lat: number; lon: number; t: number } | null = null;
  for (const r of rows) {
    const t = r[0] * 1000;
    const ais = r[5] === 1 ? "on" : "off";
    const aLat = r.length > 6 ? r[6]! : r[1];
    const aLon = r.length > 6 ? r[7]! : r[2];
    if (ais === "on") known = { lat: aLat, lon: aLon, t };
    out.push({
      t, lat: r[1], lon: r[2], sog: r[3], cog: r[4], ais, aLat, aLon,
      kLat: known?.lat ?? aLat, kLon: known?.lon ?? aLon, kT: known?.t ?? t,
    });
  }
  return out;
}

/** Stan w chwili t: interpolacja liniowa między punktami śladu (kurs po krótszym łuku). */
export function trackState(track: TrackPoint[], t: number): ShipState {
  const n = track.length;
  if (t <= track[0].t) return { ...track[0], t };
  if (t >= track[n - 1].t) return { ...track[n - 1], t };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (track[m].t <= t) lo = m;
    else hi = m;
  }
  const a = track[lo];
  const b = track[hi];
  const f = (t - a.t) / (b.t - a.t);
  const L = (x: number, y: number) => x + (y - x) * f;
  const dc = ((b.cog - a.cog + 540) % 360) - 180;
  return {
    t, lat: L(a.lat, b.lat), lon: L(a.lon, b.lon), sog: L(a.sog, b.sog),
    cog: (a.cog + dc * f + 360) % 360, ais: a.ais,
    aLat: L(a.aLat, b.aLat), aLon: L(a.aLon, b.aLon),
    kLat: a.ais === "on" ? L(a.aLat, b.aLat) : a.kLat,
    kLon: a.ais === "on" ? L(a.aLon, b.aLon) : a.kLon,
    kT: a.ais === "on" ? t : a.kT,
  };
}

export const stateAt = (ship: Ship, t: number): ShipState => trackState(ship.track, t);
