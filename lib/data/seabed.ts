/**
 * Infrastruktura na dnie z danych źródłowych: EMODnet Human Activities, HELCOM (pozwolenia UM, PL)
 * i TeleGeography (kable telekom., schematycznie, licencja NC — tylko demo).
 * Plik public/data/cables.geojson generuje offline scripts/fetch_seabed_data.py — aplikacja tylko go czyta.
 *
 * Uwaga: scenariusze incydentów (lib/data/fleet.ts) nadal opierają się na przybliżonych
 * przebiegach z lib/data/assets.ts. Ta warstwa jest niezależna i nie wpływa na scenariusze.
 */
import { toLL, type LL, type LonLat } from "../geo";

export type SeabedKind = "power" | "telecom" | "cable" | "pipeline";
export type RouteQuality = "reported" | "schematic" | "planned" | "permit" | "community" | "reconstructed";
/** Stan eksploatacji sprowadzony do kilku klas (źródła używają różnych słowników). */
export type SeabedState = "active" | "inactive" | "planned" | "unknown";

export interface SeabedLine {
  id: string;
  name: string | null;
  kind: SeabedKind;
  state: SeabedState;
  statusRaw: string | null;
  medium: string | null;
  source: string;
  quality: RouteQuality;
  lengthKm: number;
  parts: LL[][];
  /** Korekta stanu względem źródła (gdy zbiór jest nieaktualny). */
  note: string | null;
}

interface Props {
  id: string;
  name: string | null;
  kind: SeabedKind;
  source: string;
  route_quality: RouteQuality;
  medium?: string | null;
  status?: string | null;
  length_km: number;
}

type Geom = { type: "LineString"; coordinates: LonLat[] } | { type: "MultiLineString"; coordinates: LonLat[][] };

function stateOf(s: string | null | undefined): SeabedState {
  const v = (s ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (v === "inuse" || v === "active") return "active";
  if (v === "outofuse" || v === "notinuse" || v === "abandoned" || v === "decommissioned") return "inactive";
  if (v === "planned" || v === "approved" || v === "underconstruction" || v === "applicationsubmitted" || v === "precommissioning")
    return "planned";
  return "unknown";
}

/**
 * Rurociągi: zostawiamy gazociągi i nienazwane/nieopisane tylko gdy są dłuższe niż 5 km.
 * Fińskie zbiory zawierają setki krótkich ujęć wody i wylotów kanalizacji przy brzegu — to szum.
 */
function keep(p: Props): boolean {
  if (p.kind !== "pipeline") return true;
  const m = (p.medium ?? "").toLowerCase();
  if (m === "gas" || m.includes("oil")) return true;
  if (m) return false;
  return !!p.name || p.length_km >= 5;
}

/**
 * Korekty znanych nieaktualnych statusów w zbiorach źródłowych.
 * EMODnet podaje Nord Stream 1 jako „Active”, a Nord Stream 2 jako „Planned” / „Under construction”.
 */
const OVERRIDES: { match: RegExp; state: SeabedState; note: string }[] = [
  { match: /nord\s?stream/i, state: "inactive", note: "uszkodzony 26.09.2022 (eksplozje), nieczynny" },
];

let cache: Promise<SeabedLine[]> | null = null;

export function loadSeabed(): Promise<SeabedLine[]> {
  cache ??= fetch("/data/cables.geojson")
    .then((r) => {
      if (!r.ok) throw new Error(`cables.geojson: HTTP ${r.status}`);
      return r.json() as Promise<{ features: { properties: Props; geometry: Geom | null }[] }>;
    })
    .then((fc) =>
      fc.features
        .filter((f) => f.geometry && keep(f.properties))
        .map((f): SeabedLine => {
          const p = f.properties;
          const g = f.geometry!;
          const raw = g.type === "LineString" ? [g.coordinates] : g.coordinates;
          const ov = p.name ? OVERRIDES.find((o) => o.match.test(p.name!)) : undefined;
          return {
            id: p.id,
            name: p.name,
            kind: p.kind,
            state: ov ? ov.state : p.route_quality === "planned" ? "planned" : stateOf(p.status),
            statusRaw: p.status ?? null,
            medium: p.medium ?? null,
            source: p.source,
            quality: p.route_quality,
            lengthKm: p.length_km,
            parts: raw.map((part) => part.map(toLL)),
            note: ov ? `${ov.note} · w źródle: ${p.status ?? "brak statusu"}` : null,
          };
        }),
    )
    .catch((e) => {
      cache = null; // pozwól spróbować ponownie
      console.error("[seabed] nie udało się wczytać danych", e);
      return [];
    });
  return cache;
}
