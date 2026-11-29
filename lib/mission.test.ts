import { describe, expect, it } from "vitest";
import { defaultMission, parseMission, serializeMission, withRole } from "./mission";

const ASSETS = ["estlink2", "clion1"];

describe("mission state in the URL", () => {
  it("round-trips a full forensics link", () => {
    const m = {
      ...withRole(defaultMission(), "border_guard"), asset: "estlink2", mode: "forensics" as const,
      seg: { part: 0, fromKm: 20, toKm: 68 }, from: Date.parse("2024-12-22T00:00:00Z"), to: Date.parse("2024-12-28T00:00:00Z"),
      vessel: "benchmark-eagle_s", entry: Date.parse("2024-12-25T10:26:00Z"), preset: "eagle_s",
    };
    const s = serializeMission(m);
    expect(s).toContain("role=border_guard");
    expect(s).toContain("from=2024-12-22T00:00Z");
    expect(parseMission(s, ASSETS)).toEqual(m);
  });
  it("role sets its default units; explicit units override", () => {
    expect(parseMission("?role=navy", ASSETS).units).toEqual(["patrol_vessel", "helicopter", "usv"]);
    expect(parseMission("?role=navy&units=usv", ASSETS).units).toEqual(["usv"]);
  });
  it("falls back to defaults on unknown values", () => {
    const m = parseMission("?role=pirate&units=submarine&asset=atlantis&mode=x&seg=bad&from=nope", ASSETS);
    expect(m).toEqual(defaultMission());
  });
  it("default mission serialises to an empty query", () => {
    expect(serializeMission(defaultMission())).toBe("");
  });
  it("starts on the default cable; all Baltic is explicit in the link", () => {
    expect(parseMission("", ASSETS).asset).toBe("clion1");
    expect(serializeMission({ ...defaultMission(), asset: "all" })).toBe("?asset=all");
    expect(parseMission("?asset=all", ASSETS).asset).toBe("all");
  });
  it("falls back to all Baltic when the default cable is missing from the data", () => {
    expect(parseMission("", ["estlink2"]).asset).toBe("all");
  });
  it("keeps the client workspace in the link; unknown workspace falls back to the default", () => {
    const m = parseMission("?ws=interconnector", ASSETS, "estlink2");
    expect(m.ws).toBe("interconnector");
    expect(serializeMission(m)).toContain("ws=interconnector");
    expect(parseMission("?ws=nope", ASSETS).ws).toBe(defaultMission().ws);
  });
  it("starts on the fallback asset when the default cable is outside the workspace", () => {
    expect(parseMission("?ws=interconnector", ["estlink2"], "estlink2").asset).toBe("estlink2");
  });
});
