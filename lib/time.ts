export const SEC = 1000;
export const MIN = 60 * SEC;
export const H = 60 * MIN;
export const DAY = 24 * H;

/** Chwila startu sesji (zaokrąglona do minuty). Wszystkie dane przykładowe są liczone względem niej. */
export const NOW = Math.floor(Date.now() / MIN) * MIN;

const pad = (n: number) => String(n).padStart(2, "0");

export function fmtUTC(t: number, withSec = true): string {
  const d = new Date(t);
  const base = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withSec ? `${base}:${pad(d.getUTCSeconds())}` : base;
}

export function fmtDateUTC(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

export function fmtDayMonth(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}`;
}

export function fmtDur(ms: number): string {
  const m = Math.round(Math.abs(ms) / MIN);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function fmtAgo(ms: number): string {
  if (ms < MIN) return "przed chwilą";
  if (ms < DAY) return `${fmtDur(ms)} temu`;
  const d = Math.round(ms / DAY);
  return d === 1 ? "1 dzień temu" : `${d} dni temu`;
}

export const f1 = (n: number) =>
  n.toLocaleString("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const f2 = (n: number) =>
  n.toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
