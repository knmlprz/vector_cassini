import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "./snapshot";
import { ContractError, parseOptional, validateSarCatalog, validateSeaState, validateTraps } from "./validate";

const DATA = join(__dirname, "../../public/data");
const read = (f: string) => JSON.parse(readFileSync(join(DATA, f), "utf8"));
const clone = <T>(v: T): T => structuredClone(v);

/** fetch podający pliki z public/data; overrides: undefined = 404, string = surowa treść (np. zepsuty JSON). */
function stubFetch(overrides: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", async (url: string) => {
    const name = url.replace(/^\/data\//, "");
    if (name in overrides) {
      const v = overrides[name];
      if (v === undefined) return new Response("not found", { status: 404 });
      return new Response(typeof v === "string" ? v : JSON.stringify(v), { status: 200 });
    }
    try {
      return new Response(readFileSync(join(DATA, name)), { status: 200 });
    } catch {
      return new Response("not found", { status: 404 });
    }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("context file validators: valid samples", () => {
  it("accepts the real traps.geojson (every record)", () => {
    const f = validateTraps(read("traps.geojson"));
    expect(f.features.length).toBeGreaterThan(0);
  });
  it("accepts the real sar_passes.json", () => {
    expect(validateSarCatalog(read("sar_passes.json")).windows.length).toBeGreaterThan(0);
  });
  it("accepts the real sea_state.json (hour timestamps without seconds)", () => {
    const f = validateSeaState(read("sea_state.json"));
    expect(f.windows[0].series[0].t).toMatch(/T\d\d:\d\dZ$/);
  });
  it("accepts a minimal hand-written trap", () => {
    const f = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {
            id: "t1", trap_type: "anchorage", subtype: null, name: null, source: "test", source_id: null,
            quality: "community", license: "ODbL", buffered: true, area_km2: 1.2,
          },
          geometry: { type: "Polygon", coordinates: [[[18, 54], [18.1, 54], [18.1, 54.1], [18, 54]]] },
        },
      ],
    };
    expect(() => validateTraps(f)).not.toThrow();
  });
});

describe("context file validators: malformed records", () => {
  it("rejects an unknown trap_type with the record path", () => {
    const f = read("traps.geojson");
    f.features[7].properties.trap_type = "harbour";
    expect(() => validateTraps(f)).toThrow(ContractError);
    expect(() => validateTraps(f)).toThrow(/features\[7\]\.properties\.trap_type/);
  });
  it("rejects a trap ring with lat/lon outside WGS84", () => {
    const f = read("traps.geojson");
    f.features[0].geometry.coordinates[0][1] = [200, 54];
    expect(() => validateTraps(f)).toThrow(/out of WGS84 range/);
  });
  it("rejects a SAR pass with a bad orbit direction", () => {
    const f = read("sar_passes.json");
    f.windows[0].passes[0].orbit_direction = "up";
    expect(() => validateSarCatalog(f)).toThrow(/windows\[0\]\.passes\[0\]\.orbit_direction/);
  });
  it("rejects a sea-state grid row of the wrong length", () => {
    const f = read("sea_state.json");
    f.windows[1].grid.hs[0].pop();
    expect(() => validateSeaState(f)).toThrow(/windows\[1\]\.grid\.hs\[0\]/);
  });
});

describe("parseOptional", () => {
  it("missing file → null data and a warning, no throw", () => {
    const r = parseOptional("traps.geojson", undefined, validateTraps, { strict: true, missingHint: "x" });
    expect(r.data).toBeNull();
    expect(r.warning).toMatch(/missing/);
  });
  it("malformed file in strict mode → throws", () => {
    expect(() => parseOptional("traps.geojson", { type: "nope" }, validateTraps, { strict: true, missingHint: "x" })).toThrow(ContractError);
  });
  it("malformed file in lenient mode → null data and a warning", () => {
    const r = parseOptional("traps.geojson", { type: "nope" }, validateTraps, { strict: false, missingHint: "x" });
    expect(r.data).toBeNull();
    expect(r.warning).toMatch(/failed validation/);
  });
});

describe("loadSnapshot with context files", () => {
  it("loads all three real files", async () => {
    stubFetch();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await loadSnapshot("/data", { strict: true });
    expect(s.traps.length).toBe(read("traps.geojson").features.length);
    expect(s.sarCatalog?.passes.length).toBeGreaterThan(0);
    expect(s.seaState?.windows.length).toBeGreaterThan(0);
    expect(s.manifestT).toBe(Date.parse(read("manifest.json").snapshot_utc));
  });
  it("missing traps.geojson → layer hidden (empty), warning, no crash", async () => {
    stubFetch({ "traps.geojson": undefined });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await loadSnapshot("/data", { strict: true });
    expect(s.traps).toEqual([]);
    expect(s.warnings.some((w) => w.startsWith("traps.geojson missing"))).toBe(true);
  });
  it("malformed sar_passes.json: strict throws, lenient hides the layer and logs once", async () => {
    const bad = clone(read("sar_passes.json"));
    bad.windows[2].passes[1].footprint = { type: "Point", coordinates: [20, 55] };
    stubFetch({ "sar_passes.json": bad });
    await expect(loadSnapshot("/data", { strict: true })).rejects.toThrow(/sar_passes\.json: windows\[2\]\.passes\[1\]\.footprint/);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s1 = await loadSnapshot("/data", { strict: false });
    const s2 = await loadSnapshot("/data", { strict: false });
    expect(s1.sarCatalog).toBeNull();
    expect(s2.sarCatalog).toBeNull();
    expect(warn.mock.calls.filter((c) => String(c[1]).startsWith("sar_passes.json failed validation")).length).toBe(1);
  });
  it("unparsable sea_state.json in lenient mode → layer hidden", async () => {
    stubFetch({ "sea_state.json": "{not json" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await loadSnapshot("/data", { strict: false });
    expect(s.seaState).toBeNull();
    expect(s.warnings.some((w) => w.startsWith("sea_state.json failed validation"))).toBe(true);
  });
});
