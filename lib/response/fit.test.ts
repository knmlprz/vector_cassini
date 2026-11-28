import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isAlert, loadSnapshot } from "../data/snapshot";
import { alertFit } from "./alert";
import { bestFit, responseFit, timeFactor } from "./fit";
import { solarElevationDeg } from "./sun";
import { RESPONSE, UNIT_IDS, parseResponseConfig, type UnitSpec } from "./units";

const P = RESPONSE.fit;
const U = RESPONSE.units;
const raw = () => JSON.parse(readFileSync(join(__dirname, "../../config/response_units.json"), "utf8"));
// 25.12.2024 10:26 UTC (Estlink 2) — dzień w Zatoce Fińskiej; 16:44 UTC (C-Lion1) — noc
const DAY_T = Date.parse("2024-12-25T10:26:00Z");
const NIGHT_T = Date.parse("2024-12-25T16:44:00Z");
const GULF: [number, number] = [59.9, 25.2];

describe("config/response_units.json", () => {
  it("every unit parameter, base and fit constant is flagged as an assumption with a rationale", () => {
    expect(() => parseResponseConfig(raw())).not.toThrow();
    for (const u of Object.values(RESPONSE.units))
      for (const k of ["speed_kn", "range_km", "hs_limit_m", "mobilisation_min", "night_capable"] as const) {
        expect(u[k].assumption).toBe(true);
        expect(u[k].rationale.length).toBeGreaterThan(10);
      }
    for (const b of RESPONSE.bases) expect(b.assumption).toBe(true);
  });
  it("rejects a parameter without the assumption flag", () => {
    const r = raw();
    delete r.units.usv.speed_kn.assumption;
    expect(() => parseResponseConfig(r)).toThrow(/usv\.speed_kn\.assumption/);
  });
});

describe("solar elevation (day/night flag)", () => {
  it("is above the horizon at local noon in Helsinki in December and below at 16:44 UTC", () => {
    expect(solarElevationDeg(DAY_T, 60.17, 24.94)).toBeGreaterThan(3);
    expect(solarElevationDeg(DAY_T, 60.17, 24.94)).toBeLessThan(9);
    expect(solarElevationDeg(NIGHT_T, 60.17, 24.94)).toBeLessThan(-6);
  });
  it("is close to 90 − |lat − declination| at the June solstice noon on the equator meridian", () => {
    expect(solarElevationDeg(Date.parse("2024-06-20T12:00:00Z"), 0, 0)).toBeGreaterThan(65);
  });
});

describe("responseFit", () => {
  const base = { pos: GULF, t: DAY_T, bases: RESPONSE.bases, params: P };

  it("time factor is 1 up to time_full_min, 0 from time_zero_min, linear between", () => {
    expect(timeFactor(0, P)).toBe(1);
    expect(timeFactor(P.time_full_min.value, P)).toBe(1);
    expect(timeFactor(P.time_zero_min.value, P)).toBe(0);
    const mid = (P.time_full_min.value + P.time_zero_min.value) / 2;
    expect(timeFactor(mid, P)).toBeCloseTo(0.5, 6);
  });

  it("ETA = mobilisation + great-circle distance from the nearest base / speed", () => {
    const r = responseFit({ ...base, unit: U.patrol_vessel, hs: 1 });
    expect(["helsinki", "tallinn"]).toContain(r.base.id);
    const expected = U.patrol_vessel.mobilisation_min.value + (r.distanceKm / (U.patrol_vessel.speed_kn.value * 1.852)) * 60;
    expect(r.etaMin).toBeCloseTo(expected, 6);
    expect(r.feasible).toBe(true);
    expect(r.fit).toBe(Math.round(100 * timeFactor(r.etaMin, P)));
  });

  it("is infeasible with an explicit reason when Hs exceeds the unit limit", () => {
    const r = responseFit({ ...base, unit: U.usv, hs: 3.1 });
    expect(r.feasible).toBe(false);
    expect(r.fit).toBe(0);
    expect(r.blockers).toContain("Hs 3.1 m > USV drone limit 2.0 m (assumed)");
  });

  it("does not block on unknown sea state but says the limit was not checked", () => {
    const r = responseFit({ ...base, unit: U.usv, hs: null });
    expect(r.feasible).toBe(true);
    expect(r.caveats.join(" ")).toMatch(/Sea state unknown/);
  });

  it("blocks a unit that is not night-capable at night, keeps night-capable units", () => {
    const usv = responseFit({ ...base, t: NIGHT_T, unit: U.usv, hs: 0.5 });
    const heli = responseFit({ ...base, t: NIGHT_T, unit: U.helicopter, hs: 0.5 });
    expect(usv.night).toBe(true);
    expect(usv.feasible).toBe(false);
    expect(usv.blockers[0]).toMatch(/not night-capable \(assumed\)/);
    expect(heli.feasible).toBe(true);
  });

  it("blocks when the distance exceeds the unit range", () => {
    const far: UnitSpec = { ...U.usv, range_km: { ...U.usv.range_km, value: 1 } };
    const r = responseFit({ ...base, unit: far, hs: 0.5 });
    expect(r.feasible).toBe(false);
    expect(r.blockers[0]).toMatch(/range 1 km \(assumed\)/);
  });

  it("bestFit prefers feasible units, then higher fit", () => {
    const rs = UNIT_IDS.map((id) => responseFit({ ...base, t: NIGHT_T, unit: U[id], hs: 0.5 }));
    const b = bestFit(rs)!;
    expect(b.feasible).toBe(true);
    expect(b.fit).toBe(Math.max(...rs.filter((r) => r.feasible).map((r) => r.fit)));
  });
});

describe("Response Fit never changes the Cable Risk Score", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("computing fit for every alert × every unit combination leaves scores, categories and the deck unchanged", async () => {
    const DATA = join(__dirname, "../../public/data");
    vi.stubGlobal("fetch", async (url: string) => {
      try {
        return new Response(readFileSync(join(DATA, url.replace(/^\/data\//, ""))), { status: 200 });
      } catch {
        return new Response("not found", { status: 404 });
      }
    });
    const snap = await loadSnapshot("/data", { strict: true });
    const alerts = snap.ships.filter((s) => isAlert(s, snap)).slice(0, 40);
    expect(alerts.length).toBeGreaterThan(0);
    const before = JSON.stringify(alerts.map((s) => s.risk));
    const deckBefore = alerts.map((s) => s.id).join();
    const combos = [["usv"], ["helicopter"], ["patrol_vessel"], ["patrol_vessel", "helicopter", "usv"]] as const;
    for (const s of [...alerts, ...snap.benchmarks]) {
      // zamrożony obiekt: każda próba zapisu do wyniku rzuciłaby TypeError
      Object.freeze(s.risk);
      Object.freeze(s.risk.dims);
      for (const units of combos) {
        const f = alertFit(s, snap.t, units, snap.seaState);
        expect(f.results.every((r) => r.fit >= 0 && r.fit <= 100)).toBe(true);
        expect(Object.keys(f)).not.toContain("score");
      }
    }
    expect(JSON.stringify(alerts.map((s) => s.risk))).toBe(before);
    expect(snap.ships.filter((s) => isAlert(s, snap)).slice(0, 40).map((s) => s.id).join()).toBe(deckBefore);
  }, 60_000);
});
