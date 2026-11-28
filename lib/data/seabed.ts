/**
 * Infrastruktura na dnie: JEDNO źródło geometrii dla mapy, kart alertów i generatora danych.
 *
 * public/data/cables.geojson  linie ze źródeł (EMODnet, HELCOM, OSM, TeleGeography) ze stabilnymi id
 * public/data/assets.json     chronione obiekty z rejestru config/assets.json (Estlink 2, C-Lion1, …)
 * Oba pliki generuje offline scripts/fetch_seabed_data.py. Tu nie ma żadnych ręcznie rysowanych tras.
 *
 * Linie przypisane do obiektu (asset_id) trafiają do Asset.parts; pozostałe są tłem (SeabedLine).
 */
import { distKm, toLL, type LL, type LonLat } from "../geo";
import type { Asset } from "../types";
import type { AssetsFile, CableProps, CablesFile, RouteQuality, SeabedKind } from "./contract";

export type { RouteQuality, SeabedKind } from "./contract";
/** Stan eksploatacji sprowadzony do kilku klas (źródła używają różnych słowników). */
export type SeabedState = "active" | "inactive" | "planned" | "unknown";

export interface SeabedLine {
  id: string;
  name: string | null;
  kind: SeabedKind;
  state: SeabedState;
  statusRaw: string | null;
  medium: string | null;
  source: string;
  quality: RouteQuality;
  lengthKm: number;
  parts: LL[][];
}

export interface Seabed {
  /** Obiekty z rejestru, które mają geometrię w źródłach. */
  assets: Asset[];
  assetById: Record<string, Asset>;
  /** Obiekty z rejestru bez geometrii w źródłach (pokazywane jako luka w danych, nie na mapie). */
  missing: { id: string; name: string; note: string | null }[];
  /** Linie tła: nieprzypisane do żadnego obiektu. */
  lines: SeabedLine[];
}

function stateOf(s: string | null | undefined): SeabedState {
  const v = (s ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (v === "inuse" || v === "active") return "active";
  if (v === "outofuse" || v === "notinuse" || v === "abandoned" || v === "decommissioned") return "inactive";
  if (v === "planned" || v === "approved" || v === "underconstruction" || v === "applicationsubmitted" || v === "precommissioning")
    return "planned";
  return "unknown";
}

/**
 * Rurociągi tła: zostawiamy gazociągi i nienazwane/nieopisane tylko gdy są dłuższe niż 5 km.
 * Fińskie zbiory zawierają setki krótkich ujęć wody i wylotów kanalizacji przy brzegu — to szum.
 */
function keep(p: CableProps): boolean {
  if (p.kind !== "pipeline") return true;
  const m = (p.medium ?? "").toLowerCase();
  if (m === "gas" || m.includes("oil")) return true;
  if (m) return false;
  return !!p.name || p.length_km >= 5;
}

const partsOf = (g: NonNullable<CablesFile["features"][number]["geometry"]>): LL[][] =>
  (g.type === "LineString" ? [g.coordinates] : g.coordinates).map((part) => (part as LonLat[]).map(toLL));

const lengthOf = (parts: LL[][]) =>
  parts.reduce((s, line) => s + line.slice(1).reduce((t, p, i) => t + distKm(line[i], p), 0), 0);

export function buildSeabed(cables: CablesFile, assetsDoc: AssetsFile): Seabed {
  const byAsset = new Map<string, { parts: LL[][]; props: CableProps[] }>();
  const lines: SeabedLine[] = [];
  for (const f of cables.features) {
    if (!f.geometry) continue;
    const p = f.properties;
    const parts = partsOf(f.geometry);
    if (p.asset_id) {
      const e = byAsset.get(p.asset_id) ?? { parts: [], props: [] };
      e.parts.push(...parts);
      e.props.push(p);
      byAsset.set(p.asset_id, e);
      continue;
    }
    if (!keep(p)) continue;
    lines.push({
      id: p.id, name: p.name, kind: p.kind,
      state: p.route_quality === "planned" ? "planned" : stateOf(p.status),
      statusRaw: p.status ?? null, medium: p.medium ?? null, source: p.source,
      quality: p.route_quality, lengthKm: p.length_km, parts,
    });
  }

  const assets: Asset[] = [];
  const missing: Seabed["missing"] = [];
  for (const a of assetsDoc.assets) {
    const geo = byAsset.get(a.id);
    if (a.status !== "FOUND" || !geo) {
      missing.push({ id: a.id, name: a.name, note: a.note });
      continue;
    }
    assets.push({
      id: a.id, name: a.name, kind: a.kind, operator: a.operator, year: a.year,
      inactive: a.state === "inactive", note: a.note, benchmark: a.benchmark?.label ?? null,
      sources: a.sources, quality: a.route_quality, lineIds: a.line_ids, parts: geo.parts,
      lengthKm: a.length_km ?? lengthOf(geo.parts),
    });
  }
  return { assets, assetById: Object.fromEntries(assets.map((a) => [a.id, a])), missing, lines };
}

export async function loadSeabed(base = "/data"): Promise<Seabed> {
  const get = async <T,>(path: string): Promise<T> => {
    const r = await fetch(`${base}/${path}`);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return (await r.json()) as T;
  };
  const [cables, assets] = await Promise.all([get<CablesFile>("cables.geojson"), get<AssetsFile>("assets.json")]);
  return buildSeabed(cables, assets);
}
