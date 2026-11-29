import { describe, expect, it } from "vitest";
import registry from "../config/assets.json";
import built from "../public/data/assets.json";
import { DEFAULT_WORKSPACE, WORKSPACES } from "./workspace";

const REGISTRY_IDS = new Set(registry.assets.map((a) => a.id));
const FOUND = new Set(built.assets.filter((a) => a.status === "FOUND").map((a) => a.id));

describe("client workspaces (config/workspaces.json)", () => {
  it("has unique ids and labels, and the default exists", () => {
    expect(new Set(WORKSPACES.map((w) => w.id)).size).toBe(WORKSPACES.length);
    expect(new Set(WORKSPACES.map((w) => w.label)).size).toBe(WORKSPACES.length);
    expect(WORKSPACES.some((w) => w.id === DEFAULT_WORKSPACE)).toBe(true);
  });
  it.each(WORKSPACES.filter((w) => w.assetIds).map((w) => [w.id, w] as const))("%s: only registry assets, at least one with a route", (_, w) => {
    for (const id of w.assetIds!) expect(REGISTRY_IDS.has(id), id).toBe(true);
    expect(w.assetIds!.some((id) => FOUND.has(id))).toBe(true);
    expect(w.radiusKm).toBeGreaterThan(0);
  });
});
