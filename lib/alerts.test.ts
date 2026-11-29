import { describe, expect, it } from "vitest";
import { alertInfo, resolveAsset, riskColor } from "./alerts";
import type { Vessel } from "./types";

const sb = {
  assets: [{ id: "c-lion1", name: "C-Lion1", kind: "telecom", lineIds: ["tg-c-lion1-0"] }],
  assetById: { "c-lion1": { id: "c-lion1", name: "C-Lion1", kind: "telecom", lineIds: ["tg-c-lion1-0"] } },
  lines: [{ id: "emod-1", name: null, kind: "pipeline" }],
} as unknown as Parameters<typeof alertInfo>[1];

const MIN = 60_000;
const vessel = (over: Partial<Vessel>): Vessel =>
  ({
    incidents: [],
    episodes: [],
    risk: { score: 0.84, reasons: ["Reason one."], features: { speed_drop: "missing", heading_divergence: "missing", slow_distance: "missing", speed_jitter: "missing" } },
    ...over,
  }) as unknown as Vessel;

describe("alertInfo", () => {
  it("opisuje epizod: odległość, obiekt i czas w buforze", () => {
    const v = vessel({ episodes: [{ assetId: "tg-c-lion1-0", start: 0, end: 23 * MIN, distanceKm: 1, minDistM: 420, score: 0.8, source: "alerts_deck" }] });
    const a = alertInfo(v, sb, 30 * MIN);
    expect(a.reason).toBe("420 m from C-Lion1 · 23 min in buffer");
    expect(a.kind).toBe("telecom");
    expect(a.behaviourMissing).toBe(true);
    expect(a.behaviourCount).toBe(0);
  });

  it("liczy policzone cechy zachowania", () => {
    const v = vessel({ risk: { score: 0.9, reasons: [], features: { speed_drop: "real", heading_divergence: "missing", slow_distance: "synthetic", speed_jitter: "missing" } } as unknown as Vessel["risk"] });
    const a = alertInfo(v, sb, 0);
    expect(a.behaviourCount).toBe(2);
    expect(a.behaviourMissing).toBe(false);
  });

  it("z wybranym obiektem opisuje epizod na nim, nie najmocniejszy gdzie indziej", () => {
    const v = vessel({
      episodes: [
        { assetId: "emod-1", start: 0, end: 5 * MIN, distanceKm: 1, minDistM: 30, score: 0.9, source: "alerts_deck" },
        { assetId: "tg-c-lion1-0", start: 0, end: 15 * MIN, distanceKm: 1, minDistM: 37, score: 0.7, source: "alerts_deck" },
      ],
    } as Partial<Vessel>);
    expect(alertInfo(v, sb, 0).reason).toBe("30 m from unnamed line · 5 min in buffer");
    expect(alertInfo(v, sb, 0, { id: "c-lion1", lineIds: ["tg-c-lion1-0"] }).reason).toBe("37 m from C-Lion1 · 15 min in buffer");
  });

  it("bez epizodu i incydentu bierze pierwsze zdanie uzasadnienia", () => {
    expect(alertInfo(vessel({}), sb, 0).reason).toBe("Reason one.");
  });

  it("rozpoznaje linię tła bez nazwy", () => {
    expect(resolveAsset("emod-1", sb)).toEqual({ name: "unnamed line", kind: "gas" });
    expect(resolveAsset("nope", sb)).toBeNull();
  });
});

describe("riskColor", () => {
  const th = { alert: 0.4, high: 0.7 };
  it("szary poniżej progu, żółty na progu, czerwony przy górze skali", () => {
    expect(riskColor(0.2, th)).toBe("#64748b");
    expect(riskColor(0.4, th)).toBe("#eab308");
    expect(riskColor(0.7, th)).toBe("#f97316");
    expect(riskColor(0.95, th)).toBe("#ef4444");
  });
});
