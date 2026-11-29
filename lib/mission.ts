/**
 * Stan konfiguratora misji i trybu śledczego w parametrach URL (link do udostępnienia, bez backendu).
 *
 *   ?ws=interconnector&role=border_guard&units=patrol_vessel,helicopter&asset=estlink2&mode=forensics
 *    &seg=0:20.0-68.0&from=2024-12-22T00:00Z&to=2024-12-28T00:00Z&vessel=benchmark-eagle_s&preset=eagle_s
 *
 * Nieznane albo zepsute wartości wracają do domyślnych (nigdy wyjątek).
 */
import type { Segment } from "./forensics/crossings";
import { RESPONSE, ROLE_IDS, UNIT_IDS, type RoleId, type UnitId } from "./response/units";
import { DEFAULT_WORKSPACE, parseWorkspace } from "./workspace";

export type Mode = "triage" | "forensics";

export interface Mission {
  /** Przestrzeń robocza klienta z config/workspaces.json (lib/workspace.ts). */
  ws: string;
  role: RoleId;
  units: UnitId[];
  /** Id obiektu z assets.json albo "all" (cały Bałtyk). */
  asset: string;
  mode: Mode;
  /** null = cały obiekt. */
  seg: Segment | null;
  from: number | null;
  to: number | null;
  /** Wybrany wiersz w trybie śledczym (id statku + wejście w bufor). */
  vessel: string | null;
  entry: number | null;
  /** Id preset-u okna (benchmark z config/windows.json). */
  preset: string | null;
}

export const DEFAULT_ROLE: RoleId = "cable_operator";

/**
 * Obiekt, od którego startuje demo: perspektywa operatora jednego kabla zamiast całego Bałtyku.
 * C-Lion1: kabel z historią (Yi Peng 3, 11.2024) i kilkanaście alertów w snapshocie.
 * Gdy go nie ma w danych, start wraca do "all".
 */
export const DEFAULT_ASSET = "clion1";

export const defaultMission = (): Mission => ({
  ws: DEFAULT_WORKSPACE, role: DEFAULT_ROLE, units: [...RESPONSE.roles[DEFAULT_ROLE].default_units], asset: DEFAULT_ASSET, mode: "triage",
  seg: null, from: null, to: null, vessel: null, entry: null, preset: null,
});

const isoMin = (t: number) => new Date(t).toISOString().slice(0, 16) + "Z";
const parseT = (v: string | null) => {
  if (!v) return null;
  const t = Date.parse(/T\d\d:\d\dZ$/.test(v) ? v.replace(/Z$/, ":00Z") : v);
  return Number.isFinite(t) ? t : null;
};

/**
 * fallbackAsset: obiekt startowy, gdy DEFAULT_ASSET nie należy do bieżącej przestrzeni klienta
 * (bez niego start wraca do "all").
 */
export function parseMission(search: string, assetIds: readonly string[], fallbackAsset?: string): Mission {
  const q = new URLSearchParams(search);
  const m = defaultMission();
  m.ws = parseWorkspace(search);
  const role = q.get("role");
  if (role && (ROLE_IDS as string[]).includes(role)) {
    m.role = role as RoleId;
    m.units = [...RESPONSE.roles[m.role].default_units];
  }
  const units = q.get("units");
  if (units != null) {
    const u = units.split(",").filter((x): x is UnitId => (UNIT_IDS as string[]).includes(x));
    if (u.length) m.units = [...new Set(u)];
  }
  const asset = q.get("asset");
  if (asset === "all" || (asset && assetIds.includes(asset))) m.asset = asset;
  if (m.asset !== "all" && !assetIds.includes(m.asset)) m.asset = fallbackAsset && assetIds.includes(fallbackAsset) ? fallbackAsset : "all";
  if (q.get("mode") === "forensics") m.mode = "forensics";
  const seg = q.get("seg")?.match(/^(\d+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
  if (seg) m.seg = { part: +seg[1], fromKm: +seg[2], toKm: +seg[3] };
  m.from = parseT(q.get("from"));
  m.to = parseT(q.get("to"));
  if (m.from != null && m.to != null && m.to <= m.from) m.to = null;
  m.vessel = q.get("vessel") || null;
  m.entry = parseT(q.get("entry"));
  m.preset = q.get("preset") || null;
  return m;
}

export function serializeMission(m: Mission): string {
  const q = new URLSearchParams();
  const d = defaultMission();
  if (m.ws !== d.ws) q.set("ws", m.ws);
  if (m.role !== d.role) q.set("role", m.role);
  const roleDefault = RESPONSE.roles[m.role].default_units;
  if (m.units.join() !== roleDefault.join()) q.set("units", m.units.join(","));
  if (m.asset !== d.asset) q.set("asset", m.asset);
  if (m.mode === "forensics") {
    q.set("mode", "forensics");
    if (m.seg) q.set("seg", `${m.seg.part ?? 0}:${m.seg.fromKm.toFixed(1)}-${m.seg.toKm.toFixed(1)}`);
    if (m.from != null) q.set("from", isoMin(m.from));
    if (m.to != null) q.set("to", isoMin(m.to));
    if (m.preset) q.set("preset", m.preset);
    if (m.vessel) q.set("vessel", m.vessel);
    if (m.entry != null) q.set("entry", isoMin(m.entry));
  }
  const s = q.toString().replace(/%3A/g, ":").replace(/%2C/g, ",");
  return s ? `?${s}` : "";
}

/** Zmiana roli ustawia jej domyślny zestaw jednostek (zarys, sekcja 2). */
export function withRole(m: Mission, role: RoleId): Mission {
  return { ...m, role, units: [...RESPONSE.roles[role].default_units] };
}
