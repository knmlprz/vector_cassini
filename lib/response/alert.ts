/**
 * Response Fit dla karty alertu: pozycja i chwila alertu = stan statku w chwili snapshotu,
 * Hs z sea_state.json (komórka siatki albo p90 obszaru). Z karty czytamy wyłącznie ślad;
 * Cable Risk Score nie wchodzi do obliczeń i nie jest modyfikowany.
 */
import { seaStateAt } from "../data/context";
import type { SeaStateFile } from "../data/contract";
import type { LL } from "../geo";
import { trackState } from "../track";
import type { TrackPoint } from "../types";
import { bestFit, responseFit, type FitResult } from "./fit";
import { RESPONSE, type ResponseConfig, type UnitId } from "./units";

export interface AlertFit {
  pos: LL;
  t: number;
  hs: number | null;
  /** „grid cell” / „area p90” / null. */
  hsBasis: string | null;
  results: FitResult[];
  best: FitResult | null;
}

export function alertFit(
  vessel: { track: TrackPoint[] },
  t: number,
  units: readonly UnitId[],
  seaState: SeaStateFile | null,
  cfg: ResponseConfig = RESPONSE,
): AlertFit {
  const st = trackState(vessel.track, t);
  const pos: LL = st.ais === "on" ? [st.aLat, st.aLon] : [st.kLat, st.kLon];
  const sea = seaState ? seaStateAt(seaState, pos, t) : null;
  const hs = sea?.hsCell ?? sea?.hsP90 ?? null;
  const hsBasis = sea?.hsCell != null ? "grid cell" : sea?.hsP90 != null ? "area p90" : null;
  const results = units.map((id) => responseFit({ pos, t, unit: cfg.units[id], bases: cfg.bases, hs, params: cfg.fit }));
  return { pos, t, hs, hsBasis, results, best: bestFit(results) };
}
