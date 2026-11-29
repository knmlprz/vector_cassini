/**
 * Ranking przecięć w trybie śledczym. Kolejność: gotowy Cable Risk Score dopasowanego epizodu
 * z pipeline'u (alerts_deck.json albo validation_report.json), potem slow distance z pipeline'u,
 * potem dystans w buforze. Przecięcie bez epizodu = „not scored”, na końcu listy.
 * Tu nie ma żadnej formuły wyniku: wynik liczy wyłącznie Python.
 */
import type { FeatureId, WireDensity, WireFeatureValue } from "../data/contract";
import type { Asset, ScoredEpisode, Vessel } from "../types";
import { findCrossings, segmentLines, type Crossing, type CrossingOptions, type Segment } from "./crossings";

/** Tolerancja dopasowania czasu epizodu do przecięcia (rzadki AIS: granice epizodu i bufora mogą się rozjechać). */
export const MATCH_TOL_MS = 30 * 60_000;

export interface ForensicsRow {
  vessel: Vessel;
  crossing: Crossing;
  /** Epizod z pipeline'u na tym obiekcie, nachodzący na przecięcie (najwyższy wynik), albo null = not scored. */
  episode: ScoredEpisode | null;
  /** Slow distance z pipeline'u — tylko gdy dopasowany epizod jest epizodem, dla którego plik podaje wartości cech. */
  slowKm: number | null;
  slowNullReason: string | null;
  density: WireDensity | null;
  reconstructed: boolean;
}

export const episodeOnAsset = (e: ScoredEpisode, a: Pick<Asset, "id" | "lineIds">) => e.assetId === a.id || a.lineIds.includes(e.assetId);

export function matchEpisode(v: Pick<Vessel, "episodes">, a: Pick<Asset, "id" | "lineIds">, c: Pick<Crossing, "entry" | "exit">): ScoredEpisode | null {
  let best: ScoredEpisode | null = null;
  for (const e of v.episodes) {
    if (!episodeOnAsset(e, a)) continue;
    if (e.end < c.entry - MATCH_TOL_MS || e.start > c.exit + MATCH_TOL_MS) continue;
    if (!best || e.score > best.score) best = e;
  }
  return best;
}

/** Wartości cech w pliku dotyczą epizodu o najwyższym wyniku (episodes[0] z alerts_deck.json). */
function featureFor(v: Vessel, ep: ScoredEpisode | null, f: FeatureId): { value: number | null; reason: string | null } {
  if (!ep) return { value: null, reason: "not_scored" };
  const top = v.episodes.find((e) => e.source === "alerts_deck");
  if (!v.featureValues || !top || top.assetId !== ep.assetId || top.start !== ep.start)
    return { value: null, reason: "features_only_for_top_episode" };
  const fv: WireFeatureValue | undefined = v.featureValues[f];
  if (!fv) return { value: null, reason: "missing_in_file" };
  return { value: fv.value, reason: fv.null_reason };
}

export function featureValuesFor(v: Vessel, ep: ScoredEpisode | null): Record<FeatureId, { value: number | null; reason: string | null }> {
  const ids: FeatureId[] = ["speed_drop", "heading_divergence", "slow_distance", "speed_jitter"];
  return Object.fromEntries(ids.map((f) => [f, featureFor(v, ep, f)])) as Record<FeatureId, { value: number | null; reason: string | null }>;
}

export function compareRows(a: ForensicsRow, b: ForensicsRow): number {
  const sa = a.episode?.score ?? -1;
  const sb = b.episode?.score ?? -1;
  if (sa !== sb) return sb - sa;
  const da = a.slowKm ?? -1;
  const db = b.slowKm ?? -1;
  if (da !== db) return db - da;
  return b.crossing.inBufferKm - a.crossing.inBufferKm;
}

export function rankCrossings(vessels: Vessel[], asset: Asset, seg: Segment, o: CrossingOptions): ForensicsRow[] {
  const lines = segmentLines(asset.parts, seg);
  const rows: ForensicsRow[] = [];
  for (const v of vessels) {
    const first = v.track[0]?.t;
    const last = v.track[v.track.length - 1]?.t;
    if (first == null || last < o.from || first > o.to) continue;
    for (const c of findCrossings(v.track, lines, o)) {
      const episode = matchEpisode(v, asset, c);
      const slow = featureFor(v, episode, "slow_distance");
      rows.push({
        vessel: v, crossing: c, episode, slowKm: slow.value, slowNullReason: slow.value == null ? slow.reason : null,
        density: v.density, reconstructed: !!v.benchmark?.reconstructed,
      });
    }
  }
  return rows.sort(compareRows);
}

/**
 * Chwila, od której V.E.C.T.O.R. pokazałby alert: początek najwcześniejszego epizodu statku (dowolny obiekt)
 * z wynikiem ≥ progu alertu, w oknie. Pipeline liczy wynik dla całego epizodu i nie eksportuje szeregu minutowego,
 * więc to jest najwcześniejszy moment, którego dotyczy wynik ≥ progu — UI mówi to wprost.
 */
export function firstAlertEpisode(v: Pick<Vessel, "episodes">, alert: number, from: number, to: number): ScoredEpisode | null {
  let best: ScoredEpisode | null = null;
  for (const e of v.episodes) {
    if (e.score < alert || e.end < from || e.start > to) continue;
    if (!best || e.start < best.start) best = e;
  }
  return best;
}
