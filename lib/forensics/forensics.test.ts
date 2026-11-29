import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "../data/snapshot";
import { distKm, type LL } from "../geo";
import type { Asset, ScoredEpisode, TrackPoint, Vessel } from "../types";
import { findCrossings, kmAlong, lineLengthKm, segmentLines, sliceLine, type TrackLike } from "./crossings";
import { compareRows, firstAlertEpisode, matchEpisode, rankCrossings, type ForensicsRow } from "./rank";
import { buildReport, reportFilename, reportHtml } from "./report";

const T0 = Date.parse("2024-12-25T10:00:00Z");
const MIN = 60_000;
// kabel wzdłuż równoleżnika 60°N od 24°E do 25°E (~55.7 km)
const CABLE: LL[] = [[60, 24], [60, 24.5], [60, 25]];
const OPTS = { bufferKm: 2, from: T0 - 3600_000, to: T0 + 6 * 3600_000, maxGapMs: 30 * MIN };

/** Statek płynie na północ wzdłuż 24.5°E przez kabel: od 59.9° do 60.1° (~22 km), punkt co `stepMin` min. */
function northbound(stepMin: number, startLat = 59.9, endLat = 60.1, kn = 6): TrackLike[] {
  const kmh = kn * 1.852;
  const totalKm = (endLat - startLat) * 110.57;
  const totalMs = (totalKm / kmh) * 3600_000;
  const out: TrackLike[] = [];
  for (let t = 0; t <= totalMs + 1; t += stepMin * MIN) out.push({ t: T0 + t, lat: startLat + (endLat - startLat) * (t / totalMs), lon: 24.5, sog: kn });
  return out;
}

describe("segment geometry", () => {
  it("slices a line by km and projects points back onto it", () => {
    const len = lineLengthKm(CABLE);
    expect(len).toBeGreaterThan(55);
    expect(len).toBeLessThan(56);
    const s = sliceLine(CABLE, 10, 20);
    expect(lineLengthKm(s)).toBeCloseTo(10, 1);
    expect(kmAlong(CABLE, s[0]).km).toBeCloseTo(10, 1);
    expect(kmAlong(CABLE, [60.01, 24.5]).offKm).toBeCloseTo(1.1, 1);
  });
  it("whole asset (part = null) uses every part", () => {
    expect(segmentLines([CABLE, [[61, 24], [61, 25]]], { part: null, fromKm: 0, toKm: 0 })).toHaveLength(2);
    expect(segmentLines([CABLE], { part: 0, fromKm: 0, toKm: 5 })[0].length).toBeGreaterThanOrEqual(2);
  });
});

describe("findCrossings on a synthetic track", () => {
  it("dense track: one crossing, ~4 km in a 2 km buffer, entry/exit around the cable", () => {
    const tr = northbound(1);
    const cs = findCrossings(tr, [CABLE], OPTS);
    expect(cs).toHaveLength(1);
    const c = cs[0];
    expect(c.inBufferKm).toBeGreaterThan(3.5);
    expect(c.inBufferKm).toBeLessThan(4.2);
    expect(c.minDistKm).toBeLessThan(0.2);
    expect(c.reports).toBeGreaterThan(5);
    // czas przejścia 4 km przy 6 kn ≈ 21.6 min
    expect((c.exit - c.entry) / MIN).toBeGreaterThan(18);
    expect((c.exit - c.entry) / MIN).toBeLessThan(24);
  });

  it("sparse track that jumps over the buffer is still found, flagged as interpolated", () => {
    // dwa raporty po obu stronach kabla, 22 km od siebie, 60 min przerwy (< max_gap 30 min? nie) → maxGap 2 h
    const tr: TrackLike[] = [{ t: T0, lat: 59.9, lon: 24.5, sog: 12 }, { t: T0 + 60 * MIN, lat: 60.1, lon: 24.5, sog: 12 }];
    const cs = findCrossings(tr, [CABLE], { ...OPTS, maxGapMs: 2 * 3600_000 });
    expect(cs).toHaveLength(1);
    expect(cs[0].reports).toBe(0);
    expect(cs[0].interpolated).toBe(true);
  });

  it("does not interpolate across a gap longer than max_gap", () => {
    const tr: TrackLike[] = [{ t: T0, lat: 59.9, lon: 24.5, sog: 12 }, { t: T0 + 60 * MIN, lat: 60.1, lon: 24.5, sog: 12 }];
    expect(findCrossings(tr, [CABLE], OPTS)).toHaveLength(0);
  });

  it("respects the failure window and the selected km range", () => {
    const tr = northbound(1);
    expect(findCrossings(tr, [CABLE], { ...OPTS, from: T0 + 5 * 3600_000 })).toHaveLength(0);
    // statek przecina kabel na ~27.8 km; odcinek 0–10 km jest dalej niż bufor
    expect(findCrossings(tr, segmentLines([CABLE], { part: 0, fromKm: 0, toKm: 10 }), OPTS)).toHaveLength(0);
    expect(findCrossings(tr, segmentLines([CABLE], { part: 0, fromKm: 20, toKm: 35 }), OPTS)).toHaveLength(1);
  });

  it("a vessel passing 3 km away is not a crossing", () => {
    expect(findCrossings(northbound(1, 59.9, 59.97), [CABLE], OPTS)).toHaveLength(0);
    expect(distKm([59.97, 24.5], [60, 24.5])).toBeGreaterThan(3);
  });
});

const asset: Asset = {
  id: "testcable", name: "Test cable", kind: "power", operator: null, year: null, inactive: false, note: null, benchmark: null,
  sources: [], quality: [], lineIds: ["line-a"], parts: [CABLE], lengthKm: 55.7,
};
const ep = (assetId: string, startMin: number, endMin: number, score: number): ScoredEpisode => ({
  assetId, start: T0 + startMin * MIN, end: T0 + endMin * MIN, distanceKm: 4, minDistM: 10, score, source: "alerts_deck",
});
function vessel(id: string, track: TrackLike[], episodes: ScoredEpisode[]): Vessel {
  const tp: TrackPoint[] = track.map((p) => ({ ...p, cog: 0, ais: "on", aLat: p.lat, aLon: p.lon, kLat: p.lat, kLon: p.lon, kT: p.t }));
  return {
    id, name: id, mmsi: id, imo: "—", callsign: "—", flag: "FI", type: "tanker", length: 200, beam: 30, draught: 10, destination: "—",
    eta: null, built: null, navStatus: "—", evidence: "AIS_ONLY", blindSpots: [], incidents: [], track: tp,
    risk: { score: 0.5, dims: { proximity: 1, anchor: 1, behavior: 0.5, trap: 1 }, category: "anomaly", reasons: [], features: { speed_drop: "real", heading_divergence: "missing", slow_distance: "real", speed_jitter: "missing" } },
    evidenceTier: "ais_only", episodes, featureValues: { slow_distance: { value: 3.2, null_reason: null } }, density: "dense", benchmark: null, sar: null,
  };
}

describe("ranking uses the precomputed episode score only", () => {
  it("matches an episode on the asset or one of its lines that overlaps the crossing", () => {
    const v = vessel("A", northbound(1), [ep("line-a", 0, 60, 0.8), ep("other", 0, 60, 0.95)]);
    const c = findCrossings(v.track, [CABLE], OPTS)[0];
    expect(matchEpisode(v, asset, c)?.score).toBe(0.8);
    expect(matchEpisode(v, asset, { entry: T0 + 5 * 3600_000, exit: T0 + 5.1 * 3600_000 })).toBeNull();
  });

  it("sorts by score, then slow distance; a crossing with no episode is 'not scored' and last", () => {
    const vs = [
      vessel("unscored", northbound(1), []),
      vessel("low", northbound(1), [ep("testcable", 0, 60, 0.3)]),
      vessel("high", northbound(1), [ep("testcable", 0, 60, 0.9)]),
    ];
    const rows = rankCrossings(vs, asset, { part: null, fromKm: 0, toKm: 0 }, OPTS);
    expect(rows.map((r) => r.vessel.id)).toEqual(["high", "low", "unscored"]);
    expect(rows[2].episode).toBeNull();
    expect(rows[0].slowKm).toBe(3.2);
    const tie = (id: string, slow: number | null): ForensicsRow => ({ ...rows[0], vessel: vessel(id, [], []), slowKm: slow });
    expect([tie("a", null), tie("b", 4)].sort(compareRows).map((r) => r.vessel.id)).toEqual(["b", "a"]);
  });

  it("first alert episode = earliest episode ≥ threshold inside the window", () => {
    const v = vessel("x", [], [ep("a", 300, 400, 0.9), ep("b", 100, 150, 0.35), ep("c", 200, 260, 0.5)]);
    expect(firstAlertEpisode(v, 0.4, T0, T0 + 24 * 3600_000)?.assetId).toBe("c");
    expect(firstAlertEpisode(v, 0.95, T0, T0 + 24 * 3600_000)).toBeNull();
  });
});

describe("Eagle S preset on the committed data", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("finds Eagle S on Estlink 2 in the eagle_s window; first alert-level episode precedes the C-Lion1 failure", async () => {
    const DATA = join(__dirname, "../../public/data");
    vi.stubGlobal("fetch", async (url: string) => {
      try {
        return new Response(readFileSync(join(DATA, url.replace(/^\/data\//, ""))), { status: 200 });
      } catch {
        return new Response("not found", { status: 404 });
      }
    });
    const snap = await loadSnapshot("/data", { strict: true });
    const w = snap.windows.find((x) => x.id === "eagle_s")!;
    const a = snap.assetById["estlink2"];
    const o = { bufferKm: snap.config.episode?.buffer_m ? snap.config.episode.buffer_m / 1000 : 2, from: w.start, to: w.end, maxGapMs: 30 * MIN };
    const rows = rankCrossings([...snap.ships, ...snap.benchmarks], a, { part: null, fromKm: 0, toKm: 0 }, o);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].vessel.id).toBe("benchmark-eagle_s");
    expect(rows[0].episode?.score).toBeCloseTo(0.3162, 4);
    const flag = firstAlertEpisode(rows[0].vessel, snap.config.thresholds.alert, w.start, w.end)!;
    const clion = snap.failures.find((f) => f.windowId === "eagle_s" && f.assetId === "clion1")!;
    expect(flag.start).toBeLessThan(clion.t);

    const rep = buildReport({ snap, asset: a, segment: { part: null, fromKm: 0, toKm: 0 }, from: w.start, to: w.end, bufferKm: o.bufferKm, rows });
    expect(rep.data_provenance.reconstructed_disclaimer).toMatch(/RECONSTRUCTED FROM PUBLIC REPORTS/);
    expect(rep.ranked_vessels[0].features.heading_divergence.null_reason).toBeTruthy();
    expect(reportFilename(rep, "json")).toMatch(/^vector_forensics_estlink2_20241222T0000Z-20241228T0000Z\.json$/);
    const html = reportHtml(rep);
    expect(html).toContain("Eagle S");
    expect(html).not.toMatch(/<script/i);
  }, 60_000);
});
