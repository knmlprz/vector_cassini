/**
 * Przestrzenie robocze klientów (config/workspaces.json): widok zawężony do obiektów jednego klienta.
 *
 * Tylko UI: bez logowania i backendu. Zawężenie działa na wczytanym snapshocie (filtr, nie przeliczenie):
 * Cable Risk Score i pliki w public/data/ zostają bez zmian. W wdrożeniu separacja klientów to osobny build
 * z samymi ich obiektami (strona /limitations); tu pokazujemy, jak taki widok wygląda.
 */
import raw from "../config/workspaces.json";
import type { Snapshot } from "./data/snapshot";
import { nearestOnParts, type LL } from "./geo";
import type { Asset, Vessel } from "./types";

export interface Workspace {
  id: string;
  label: string;
  /** null = wszystkie obiekty (widok służb). */
  assetIds: string[] | null;
  radiusKm: number;
  /** true = wszystkie statki z nagrania AIS (obraz ruchu w całym akwenie); false = tylko te w promieniu radiusKm. */
  allVessels: boolean;
}

interface WireWorkspace {
  id: string;
  label: string;
  asset_ids: string[] | "all";
  vessel_radius_km?: number;
  /** "all" = wszystkie statki z nagrania AIS, "near" (domyślnie) = tylko w promieniu vessel_radius_km. */
  vessels?: "all" | "near";
}

const FILE = raw as { default: string; workspaces: WireWorkspace[] };

export const WORKSPACES: Workspace[] = FILE.workspaces.map((w) => ({
  id: w.id,
  label: w.label,
  assetIds: w.asset_ids === "all" ? null : [...w.asset_ids],
  radiusKm: w.vessel_radius_km ?? 10,
  allVessels: w.vessels === "all",
}));
export const DEFAULT_WORKSPACE = WORKSPACES.some((w) => w.id === FILE.default) ? FILE.default : WORKSPACES[0].id;
export const WORKSPACE_IDS = WORKSPACES.map((w) => w.id);
export const workspaceById = (id: string): Workspace => WORKSPACES.find((w) => w.id === id) ?? WORKSPACES.find((w) => w.id === DEFAULT_WORKSPACE)!;
/** Przestrzeń klienta (zawężona), a nie widok służb. */
export const isClientWorkspace = (w: Workspace) => w.assetIds !== null;

/** ?ws=… z URL; nieznana wartość = domyślna przestrzeń. */
export function parseWorkspace(search: string): string {
  const v = new URLSearchParams(search).get("ws");
  return v && WORKSPACE_IDS.includes(v) ? v : DEFAULT_WORKSPACE;
}

type BBox = [number, number, number, number]; // latMin, lonMin, latMax, lonMax

function bboxOf(parts: LL[][], padKm: number): BBox {
  let b: BBox = [90, 180, -90, -180];
  for (const line of parts) for (const [la, lo] of line) b = [Math.min(b[0], la), Math.min(b[1], lo), Math.max(b[2], la), Math.max(b[3], lo)];
  const dLat = padKm / 110.57;
  const dLon = padKm / (111.32 * Math.max(0.2, Math.cos((((b[0] + b[2]) / 2) * Math.PI) / 180)));
  return [b[0] - dLat, b[1] - dLon, b[2] + dLat, b[3] + dLon];
}
const inBox = (b: BBox, la: number, lo: number) => la >= b[0] && la <= b[2] && lo >= b[1] && lo <= b[3];
const boxesOverlap = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/**
 * Snapshot widziany z przestrzeni klienta: tylko jego obiekty, statki (wszystkie z nagrania AIS przy
 * vessels: "all", inaczej te, których ślad zbliża się do obiektów na promień przestrzeni), alerty, incydenty i epizody na tych obiektach, pułapki i echa SAR w zasięgu.
 * Linie tła (cudze kable i rurociągi) są ukryte. Widok służb zwraca snapshot bez zmian.
 */
export function scopeSnapshot(snap: Snapshot, ws: Workspace): Snapshot {
  if (!ws.assetIds) return snap;
  const ids = new Set(ws.assetIds);
  const assets = snap.assets.filter((a) => ids.has(a.id));
  const scopeIds = new Set<string>([...assets.map((a) => a.id), ...assets.flatMap((a) => a.lineIds)]);
  const onScope = (id: string) => scopeIds.has(id);
  const zones = assets.map((a) => ({ a, box: bboxOf(a.parts, ws.radiusKm) }));

  const near = (la: number, lo: number) =>
    zones.some(({ a, box }) => inBox(box, la, lo) && nearestOnParts([la, lo], a.parts).km <= ws.radiusKm);
  const vesselNear = (v: Vessel) => v.track.some((p) => near(p.lat, p.lon));
  // klon statku z alertami tylko na obiektach klienta (wynik ryzyka bez zmian: liczony w pipeline)
  const scopeVessel = (v: Vessel): Vessel => ({
    ...v,
    episodes: v.episodes.filter((e) => onScope(e.assetId)),
    incidents: v.incidents.filter((i) => i.assetIds.some(onScope)),
  });

  const ships = (ws.allVessels ? snap.ships : snap.ships.filter(vesselNear)).map(scopeVessel);
  const failures = snap.failures.filter((f) => (f.assetId != null && ids.has(f.assetId)) || (f.lineId != null && scopeIds.has(f.lineId)));
  const benchWindows = new Set(failures.map((f) => f.windowId));
  const benchmarks = snap.benchmarks.filter((b) => b.benchmark && benchWindows.has(b.benchmark.windowId)).map(scopeVessel);
  const shipById = Object.fromEntries([...ships, ...benchmarks].map((s) => [s.id, s]));
  const incidents = snap.incidents.filter((i) => shipById[i.shipId] && i.assetIds.some(onScope));
  const assetById: Record<string, Asset> = Object.fromEntries(assets.map((a) => [a.id, a]));

  return {
    ...snap,
    ships,
    benchmarks,
    shipById,
    incidents,
    failures,
    assets,
    assetById,
    seabed: { assets, assetById, missing: snap.seabed.missing.filter((m) => ids.has(m.id)), lines: [] },
    traps: snap.traps.filter((t) => zones.some(({ box }) => boxesOverlap(box, t.bbox))),
    windows: snap.windows.filter((w) => w.kind !== "benchmark" || benchWindows.has(w.id)),
    benchmarkMeta: Object.fromEntries(Object.entries(snap.benchmarkMeta).filter(([k]) => benchWindows.has(k))),
    optical: Object.fromEntries(Object.entries(snap.optical).filter(([k]) => benchWindows.has(k))),
    sar: snap.sar && {
      ...snap.sar,
      darkCards: snap.sar.darkCards.filter((c) => onScope(c.assetId)),
      scenes: snap.sar.scenes.map((s) => ({ ...s, echoes: s.echoes.filter((e) => near(e.lat, e.lon)) })),
    },
  };
}
