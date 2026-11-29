import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "./snapshot";
import { existsSync } from "node:fs";
import {
  ContractError, parseOptional, validateOpticalContext, validateSarCatalog, validateSarDetections, validateSeaState, validateTraps,
} from "./validate";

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
  it("accepts the real sar_detections.json, and every chip it names exists", () => {
    const f = validateSarDetections(read("sar_detections.json"));
    const chips = [...f.scenes.flatMap((s) => s.detections.map((d) => (d as { chip?: { path: string } }).chip)), ...f.dark_vessel_cards.map((d) => d.chip)];
    for (const c of chips) if (c) expect(existsSync(join(DATA, c.path)), c.path).toBe(true);
  });
  it("rejects a SAR echo with an unknown result", () => {
    const f = read("sar_detections.json");
    f.scenes[0].detections[0].result = "dark";
    expect(() => validateSarDetections(f)).toThrow(/sar_detections\.json: scenes\[0\]\.detections\[0\]\.result/);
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

describe("optical_context.json", () => {
  it("accepts the real file and every chip it names exists", () => {
    const f = validateOpticalContext(read("optical_context.json"));
    expect(f.items.length).toBeGreaterThan(0);
    for (const s of f.items.flatMap((i) => i.scenes))
      for (const chip of [s.chip_zoom, s.chip_context]) if (chip) expect(() => readFileSync(join(DATA, chip))).not.toThrow();
  });
  it("rejects a measured scene without a length", () => {
    const f = read("optical_context.json");
    const j = f.items[0].scenes.findIndex((s: { status: string }) => s.status === "measured");
    delete f.items[0].scenes[j].detection.length_m;
    expect(() => validateOpticalContext(f)).toThrow(`items[0].scenes[${j}].detection`);
  });
  it("rejects a chip path that leaves public/data", () => {
    const f = read("optical_context.json");
    f.items[0].scenes.find((s: { chip_zoom?: string }) => s.chip_zoom).chip_zoom = "../secret.png";
    expect(() => validateOpticalContext(f)).toThrow(/chip paths/);
  });
  it("loadSnapshot groups it by benchmark window with full chip URLs", async () => {
    stubFetch();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = await loadSnapshot("/data", { strict: true });
    const yp = s.optical.yi_peng_3?.[0];
    expect(yp?.scenes.some((x) => x.status === "measured" && x.chipZoom?.startsWith("/data/optical_chips/"))).toBe(true);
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
