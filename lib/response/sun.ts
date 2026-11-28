/**
 * Wysokość Słońca nad horyzontem (stopnie) — przybliżony algorytm U.S. Naval Observatory
 * („Approximate Solar Coordinates”), dokładność ok. 1° w latach 1950–2050. Wystarcza do flagi dzień/noc.
 */
const RAD = Math.PI / 180;
const mod = (x: number, m: number) => ((x % m) + m) % m;

export function solarElevationDeg(t: number, lat: number, lon: number): number {
  const d = t / 86_400_000 + 2440587.5 - 2451545.0; // doby od J2000.0
  const g = mod(357.529 + 0.98560028 * d, 360) * RAD; // anomalia średnia
  const q = mod(280.459 + 0.98564736 * d, 360); // długość średnia
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD; // długość ekliptyczna
  const e = (23.439 - 0.00000036 * d) * RAD; // nachylenie ekliptyki
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / RAD;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmstH = mod(18.697374558 + 24.06570982441908 * d, 24);
  const ha = (gmstH * 15 + lon - ra) * RAD; // kąt godzinny
  const phi = lat * RAD;
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha)) / RAD;
}
