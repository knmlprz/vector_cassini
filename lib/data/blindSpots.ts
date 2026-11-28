/**
 * Sensor Blind Spots: lista ograniczeń czujników dla jednej karty, wyliczana z danych kontekstu,
 * a nie zapisana prozą osobno dla każdego statku.
 */
import { HIGH_SEA_STATE_HS_M, SAR_AUDIT_WINDOW_H, type CatalogPass } from "./context";

export interface BlindSpot {
  id: "no_sar" | "high_sea" | "sea_unknown" | "route_uncertainty" | "anchor_unobservable";
  text: string;
  /** Skąd wiadomo (podpis pod pozycją). */
  basis: string;
}

export interface BlindSpotInput {
  /** Najbliższy przelot Sentinel-1 nad pozycją w oknie ±SAR_AUDIT_WINDOW_H (null = brak). */
  pass: CatalogPass | null;
  /** false = sar_passes.json niewczytany: wtedy też nie ma audytu, ale z innego powodu. */
  sarCatalogLoaded: boolean;
  /** Hs (m) przy pozycji albo null, gdy brak danych. */
  hs: number | null;
}

export function blindSpots({ pass, sarCatalogLoaded, hs }: BlindSpotInput): BlindSpot[] {
  const out: BlindSpot[] = [];
  if (!pass)
    out.push({
      id: "no_sar",
      text: `No SAR pass within ±${SAR_AUDIT_WINDOW_H} h — physical audit unavailable`,
      basis: sarCatalogLoaded ? "Copernicus Sentinel-1 · CDSE catalogue" : "sar_passes.json not loaded",
    });
  if (hs == null)
    out.push({ id: "sea_unknown", text: "Sea state unknown here — radar detectability of small craft not assessed", basis: "Copernicus Marine · no window covers this position/time" });
  else if (hs > HIGH_SEA_STATE_HS_M)
    out.push({
      id: "high_sea",
      text: "High sea state — small craft may be missed by radar",
      basis: `Copernicus Marine · Hs ${hs.toFixed(1)} m > HIGH_SEA_STATE_HS_M = ${HIGH_SEA_STATE_HS_M} m`,
    });
  out.push({ id: "route_uncertainty", text: "Cable route positional uncertainty — public route data", basis: "EMODnet · HELCOM · OSM · TeleGeography" });
  out.push({ id: "anchor_unobservable", text: "Anchor not observable from orbit — behaviour-based inference", basis: "AIS behaviour features" });
  return out;
}
