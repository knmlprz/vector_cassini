/**
 * Parametry jednostek reagowania z config/response_units.json (założenia zespołu, nie dane służb).
 * Plik jest dołączany przy buildzie (import JSON), więc działa też offline i z dysku.
 */
import raw from "../../config/response_units.json";

/** Każda liczba w configu niesie flagę założenia i uzasadnienie; UI pokazuje „assumed”. */
export interface Assumed<T> {
  value: T;
  assumption: true;
  rationale: string;
}

export type UnitId = "patrol_vessel" | "helicopter" | "usv";
export type RoleId = "cable_operator" | "windfarm_operator" | "border_guard" | "navy";

export interface UnitSpec {
  id: UnitId;
  label: string;
  speed_kn: Assumed<number>;
  range_km: Assumed<number>;
  /** null = wysokość fali nie ogranicza tej jednostki (np. śmigłowiec: ogranicza wiatr, którego nie mamy). */
  hs_limit_m: Assumed<number | null>;
  mobilisation_min: Assumed<number>;
  night_capable: Assumed<boolean>;
}

export interface Base {
  id: string;
  name: string;
  lat: number;
  lon: number;
  assumption: true;
  rationale: string;
}

export interface RoleSpec {
  id: RoleId;
  label: string;
  default_units: UnitId[];
  dispatch_label: string;
  dispatch_note: string;
}

export interface FitParams {
  time_full_min: Assumed<number>;
  time_zero_min: Assumed<number>;
  night_sun_elevation_deg: Assumed<number>;
}

export interface ResponseConfig {
  version: string;
  fit: FitParams;
  bases: Base[];
  units: Record<UnitId, UnitSpec>;
  roles: Record<RoleId, RoleSpec>;
}

export const UNIT_IDS: UnitId[] = ["patrol_vessel", "helicopter", "usv"];
export const ROLE_IDS: RoleId[] = ["cable_operator", "windfarm_operator", "border_guard", "navy"];

/** Sprawdza kształt i to, że KAŻDA wartość jest oznaczona jako założenie (test w fit.test.ts). */
export function parseResponseConfig(r: unknown): ResponseConfig {
  const o = r as Record<string, any>;
  const need = (cond: unknown, what: string) => {
    if (!cond) throw new Error(`config/response_units.json: ${what}`);
  };
  const assumed = (a: any, path: string, type: "number" | "boolean" | "number|null") => {
    need(a && a.assumption === true, `${path}.assumption must be true`);
    need(typeof a.rationale === "string" && a.rationale.length > 10, `${path}.rationale missing`);
    const ok = type === "number|null" ? a.value === null || typeof a.value === "number" : typeof a.value === type;
    need(ok, `${path}.value must be ${type}`);
  };
  need(o && typeof o.version === "string", "version missing");
  for (const k of ["time_full_min", "time_zero_min", "night_sun_elevation_deg"]) assumed(o.fit?.[k], `fit.${k}`, "number");
  need(o.fit.time_zero_min.value > o.fit.time_full_min.value, "fit.time_zero_min must exceed time_full_min");
  need(Array.isArray(o.bases) && o.bases.length > 0, "bases missing");
  for (const b of o.bases) {
    need(typeof b.id === "string" && typeof b.lat === "number" && typeof b.lon === "number", `base ${b.id}: id/lat/lon`);
    need(b.assumption === true && typeof b.rationale === "string", `base ${b.id}: assumption + rationale`);
  }
  const units = {} as Record<UnitId, UnitSpec>;
  for (const id of UNIT_IDS) {
    const u = o.units?.[id];
    need(u && typeof u.label === "string", `units.${id} missing`);
    assumed(u.speed_kn, `units.${id}.speed_kn`, "number");
    assumed(u.range_km, `units.${id}.range_km`, "number");
    assumed(u.hs_limit_m, `units.${id}.hs_limit_m`, "number|null");
    assumed(u.mobilisation_min, `units.${id}.mobilisation_min`, "number");
    assumed(u.night_capable, `units.${id}.night_capable`, "boolean");
    need(u.speed_kn.value > 0, `units.${id}.speed_kn must be > 0`);
    units[id] = { ...u, id };
  }
  const roles = {} as Record<RoleId, RoleSpec>;
  for (const id of ROLE_IDS) {
    const ro = o.roles?.[id];
    need(ro && typeof ro.label === "string" && typeof ro.dispatch_label === "string", `roles.${id} missing`);
    need(Array.isArray(ro.default_units) && ro.default_units.every((u: string) => (UNIT_IDS as string[]).includes(u)), `roles.${id}.default_units`);
    roles[id] = { ...ro, id };
  }
  return { version: o.version, fit: o.fit, bases: o.bases, units, roles };
}

export const RESPONSE: ResponseConfig = parseResponseConfig(raw);
