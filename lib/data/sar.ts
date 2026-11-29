/**
 * Echa Sentinel-1 dopasowane do AIS (sar_detections.json, pola sar_* w alerts_deck.json).
 *
 * Wszystko policzył pipeline (scripts/sar/match_ais.py); tu tylko zamiana formatu na typy aplikacji.
 * Poziom dowodu nigdy nie zmienia Cable Risk Score. Mapa i karty pokazują wyłącznie sceny z chwili snapshotu
 * (AIS snapshotu w chwili zdjęcia): sceny z innych chwil zostają w raporcie (docs/SAR.md).
 */
import type { LL } from "../geo";
import type { SarDetectionsFile, WireDarkCard, WireSarChip, WireSarResult, WireSarScene, WireVesselSar } from "./contract";

export interface SarChip {
  /** URL względem bazy danych (np. /data/sar_chips/…png). */
  src: string;
  sizePx: number;
  pixelM: number;
  echoPx: [number, number];
  aisPx: [number, number] | null;
  northDeg: number;
}

export interface VesselSar {
  tier: WireVesselSar["evidence_tier"];
  sceneId: string;
  t: number;
  platform: string | null;
  offsetM: number;
  reviewRequired: boolean;
  echo: { lat: number; lon: number; lengthM: number; peakDb: number } | null;
  /** Pozycja AIS w chwili zdjęcia (interpolowana) i odstęp od najbliższego raportu. */
  aisAt: { lat: number; lon: number; dtToReportS: number } | null;
  chip: SarChip | null;
}

export interface DarkCard {
  id: string;
  sceneId: string;
  t: number;
  lat: number;
  lon: number;
  assetId: string;
  assetDistanceM: number;
  lengthM: number;
  peakDb: number;
  nearestAisM: number | null;
  note: string;
  chip: SarChip | null;
}

export interface SarEcho {
  id: string;
  lat: number;
  lon: number;
  result: WireSarResult;
  vesselId: string | null;
  offsetM: number | null;
  lengthM: number;
  peakDb: number;
  aisAt: LL | null;
}

export interface SarScene {
  id: string;
  t: number;
  platform: string | null;
  /** Obrys klatki ∩ wycinek: obszar, w którym radar faktycznie patrzył (prostokąt wycinka w WGS84). */
  bbox: [number, number, number, number];
  footprint: LL[][];
  reception: "adequate" | "partial" | "none";
  receptionNote: string | null;
  explainedFraction: number | null;
  echoes: SarEcho[];
  counts: Record<string, number>;
}

export interface SarData {
  scenes: SarScene[];
  darkCards: DarkCard[];
  license: string;
  source: string;
}

const ms = (iso: string) => Date.parse(iso);

export function chipFrom(c: WireSarChip | null | undefined, base: string): SarChip | null {
  if (!c) return null;
  return { src: `${base}/${c.path}`, sizePx: c.size_px, pixelM: c.pixel_m, echoPx: c.echo_px, aisPx: c.ais_px, northDeg: c.north_deg };
}

export function vesselSarFrom(v: WireVesselSar | undefined, base: string): VesselSar | null {
  if (!v) return null;
  return {
    tier: v.evidence_tier, sceneId: v.scene_id, t: ms(v.t_utc), platform: v.platform ?? null, offsetM: v.offset_m,
    reviewRequired: v.review_required,
    echo: v.echo ? { lat: v.echo.lat, lon: v.echo.lon, lengthM: v.echo.length_m_rough, peakDb: v.echo.peak_db } : null,
    aisAt: v.ais_at_acquisition ? { lat: v.ais_at_acquisition.lat, lon: v.ais_at_acquisition.lon, dtToReportS: v.ais_at_acquisition.dt_to_report_s } : null,
    chip: chipFrom(v.chip, base),
  };
}

export function darkCardFrom(d: WireDarkCard, base: string): DarkCard {
  return {
    id: d.id, sceneId: d.scene_id, t: ms(d.t_utc), lat: d.lat, lon: d.lon, assetId: d.asset_id, assetDistanceM: d.asset_distance_m,
    lengthM: d.length_m_rough, peakDb: d.peak_db, nearestAisM: d.nearest_ais_m, note: d.note, chip: chipFrom(d.chip, base),
  };
}

function polysOf(g: WireSarScene["footprint"]): LL[][] {
  const flip = (ring: number[][]) => ring.map(([lon, lat]) => [lat, lon] as LL);
  if (g.type === "Polygon") return [flip((g.coordinates as number[][][])[0])];
  return (g.coordinates as number[][][][]).map((p) => flip(p[0]));
}

/** Tylko sceny z AIS snapshotu w chwili zdjęcia (ta sama chwila co mapa) i karty z tych scen. */
export function sarDataFrom(f: SarDetectionsFile, deckCards: WireDarkCard[] | undefined, base: string): SarData {
  const scenes = f.scenes
    .filter((s) => s.ais_coverage === "recorded_ais")
    .map((s): SarScene => ({
      id: s.id, t: ms(s.t_utc), platform: s.platform, bbox: s.subset_bbox, footprint: polysOf(s.footprint),
      reception: s.ais_reception ?? "adequate", receptionNote: s.ais_reception_note ?? null, explainedFraction: s.ais_explained_fraction ?? null,
      counts: s.counts,
      echoes: s.detections.map((d) => ({
        id: d.id, lat: d.lat, lon: d.lon, result: d.result, vesselId: d.vessel_id, offsetM: d.offset_m, lengthM: d.length_m_rough,
        peakDb: d.peak_db, aisAt: d.ais_at_acquisition ? [d.ais_at_acquisition.lat, d.ais_at_acquisition.lon] : null,
      })),
    }));
  const ids = new Set(scenes.map((s) => s.id));
  const cards = (deckCards ?? f.dark_vessel_cards).filter((c) => c.ais_source === "snapshot" && ids.has(c.scene_id));
  return { scenes, darkCards: cards.map((c) => darkCardFrom(c, base)), license: f.license, source: f.source };
}

/** Echa, które UI rysuje osobnym kolorem. */
export type EchoClass = "matched" | "dark" | "ambiguous" | "unexplained";

export function echoClass(r: WireSarResult): EchoClass {
  if (r === "matched" || r === "position_integrity_candidate") return "matched";
  if (r === "unmatched_near_asset") return "dark";
  if (r === "unmatched_ais_ambiguous") return "ambiguous";
  return "unexplained";
}
