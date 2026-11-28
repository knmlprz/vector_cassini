/**
 * Pomocnicze funkcje trybu śledczego dla UI: nazwy obiektów, przeloty SAR nad odcinkiem,
 * presety okien (benchmarki z config/windows.json) i „incydent” do odtwarzania śladu na mapie.
 */
import { groupPasses, type PassGroup } from "../data/context";
import type { Failure, Snapshot } from "../data/snapshot";
import { pointInPoly, type LL } from "../geo";
import { H, MIN, fmtDur, fmtUTC } from "../time";
import type { Asset, Incident, ScoredEpisode } from "../types";
import type { ForensicsRow } from "./rank";

/** Demo: jedno kliknięcie ustawia obiekt, okno i statek (zarys, sekcja 12 — pitch). */
export const DEMO_PRESET_ID = "eagle_s";
export const DEMO_PRESET_LABEL = "Replay: Eagle S, 25.12.2024";
export const DEMO_VESSEL_ID = "benchmark-eagle_s";

export function assetOrLineName(snap: Snapshot, id: string | null): string {
  if (!id) return "—";
  const a = snap.assetById[id] ?? snap.assets.find((x) => x.lineIds.includes(id));
  if (a) return a.name;
  const l = snap.seabed.lines.find((x) => x.id === id);
  return l?.name ?? id;
}

export const failureName = (snap: Snapshot, f: Failure) => assetOrLineName(snap, f.assetId ?? f.lineId);

export const failureOnAsset = (f: Failure, a: Pick<Asset, "id" | "lineIds">) =>
  f.assetId === a.id || (f.lineId != null && a.lineIds.includes(f.lineId));

/** Prawdziwe przeloty Sentinel-1 w oknie, których scena obejmuje jakikolwiek punkt odcinka. null = katalog niewczytany. */
export function sarPassesOver(snap: Snapshot, lines: LL[][], from: number, to: number): PassGroup[] | null {
  if (!snap.sarCatalog) return null;
  const pts = lines.flat();
  const sampled = pts.filter((_, k) => k % Math.max(1, Math.floor(pts.length / 200)) === 0);
  return groupPasses(
    snap.sarCatalog.passes.filter((p) => p.t >= from && p.t <= to && p.polys.some((poly) => sampled.some((pt) => pointInPoly(pt, poly)))),
  );
}

export interface WindowPreset {
  id: string;
  label: string;
  assetId: string | null;
  from: number;
  to: number;
  vesselId: string | null;
}

/** Presety z okien benchmarków: obiekt = pierwsza w czasie awaria z trasą w rejestrze. */
export function windowPresets(snap: Snapshot): WindowPreset[] {
  return snap.windows
    .filter((w) => w.kind === "benchmark")
    .map((w) => {
      const f = snap.failures
        .filter((x) => x.windowId === w.id && x.assetId && snap.assetById[x.assetId]?.parts.length)
        .sort((a, b) => a.t - b.t)[0];
      const v = snap.benchmarks.find((b) => b.benchmark?.windowId === w.id);
      return { id: w.id, label: w.label, assetId: f?.assetId ?? null, from: w.start, to: w.end, vesselId: v?.id ?? null };
    });
}

export const rowKey = (r: Pick<ForensicsRow, "vessel" | "crossing">) => `${r.vessel.id}@${r.crossing.entry}`;

/** Różnica czasu „X przed/po Y” prostym językiem. */
export const relTime = (t: number, ref: number) => (Math.abs(t - ref) < MIN ? "at the same minute as" : `${fmtDur(t - ref)} ${t < ref ? "before" : "after"}`);

/**
 * Odtworzenie przecięcia jako Incident dla istniejącego podglądu na mapie (MapView, oś czasu).
 * Ślad przycięty do okna awarii; czerwony odcinek = pobyt w buforze.
 */
export function replayIncident(
  snap: Snapshot, row: ForensicsRow, asset: Asset, from: number, to: number, flag: ScoredEpisode | null,
): Incident {
  const v = row.vessel;
  let track = v.track.filter((p) => p.t >= from - 30 * MIN && p.t <= to + 30 * MIN);
  if (track.length < 2) track = v.track;
  const th = snap.config.thresholds;
  const score = row.episode?.score ?? null;
  const fails = snap.failures.filter((f) => f.t >= from && f.t <= to && (f.windowId === v.benchmark?.windowId || failureOnAsset(f, asset)));
  const events: Incident["events"] = [
    { t: row.crossing.entry, kind: "cable" as const, text: `Enters the ${asset.name} segment buffer` },
    { t: row.crossing.exit, kind: "info" as const, text: `Leaves the buffer (${row.crossing.inBufferKm.toFixed(1)} km inside)` },
    ...fails.map((f) => ({ t: f.t, kind: "cable" as const, text: `Reported failure: ${failureName(snap, f)} (sourced)` })),
    ...(flag
      ? [{ t: flag.start, kind: "speed" as const, text: `V.E.C.T.O.R. would have flagged here: episode on ${assetOrLineName(snap, flag.assetId)} scored ${flag.score.toFixed(2)} ≥ ${th.alert.toFixed(2)}` }]
      : []),
  ].sort((a, b) => a.t - b.t);
  return {
    id: `forensics-${v.id}-${row.crossing.entry}`, shipId: v.id, type: "ANCHOR_DRAG",
    title: `${v.name} over ${asset.name}`, start: row.crossing.entry, end: Math.max(row.crossing.exit, row.crossing.entry + MIN),
    ongoing: false, assetIds: [asset.id],
    severity: score == null ? "low" : score >= th.high ? "high" : score >= th.alert ? "medium" : "low",
    evidence: v.evidence,
    summary: `Crossing ${fmtUTC(row.crossing.entry, false)}–${fmtUTC(row.crossing.exit, false)} UTC.`,
    metrics: [], events, track, trackReconstructed: row.reconstructed, sar: [], status: score == null ? "not scored" : `score ${score.toFixed(2)}`,
  };
}

/** Domyślna prędkość odtwarzania: cały ślad w około minutę, ale z listy 1×/10×/60×/600×. */
export function defaultReplaySpeed(spanMs: number): number {
  return spanMs > 2 * H ? 600 : spanMs > 20 * MIN ? 60 : 10;
}
export const REPLAY_SPEEDS = [1, 10, 60, 600];
