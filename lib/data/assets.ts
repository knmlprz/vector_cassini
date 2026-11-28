/**
 * Infrastruktura na dnie — PRZEBIEGI PRZYBLIŻONE, tylko do demo UI.
 * Docelowo: EMODnet Human Activities (kable, rurociągi) + Submarine Cable Map.
 */
import { distKm, toLL, type LonLat } from "../geo";
import type { Asset, AssetKind } from "../types";

function asset(
  id: string,
  name: string,
  kind: AssetKind,
  operator: string,
  year: number,
  status: string,
  coords: LonLat[],
  inactive = false,
): Asset {
  const line = coords.map(toLL);
  let lengthKm = 0;
  for (let i = 1; i < line.length; i++) lengthKm += distKm(line[i - 1], line[i]);
  return { id, name, kind, operator, year, status, inactive, line, lengthKm };
}

export const ASSETS: Asset[] = [
  // ── Kable energetyczne ──────────────────────────────────────────
  asset("estlink1", "Estlink 1", "power", "Elering / Fingrid", 2006, "czynny", [
    [24.55, 60.08], [24.5, 59.75], [24.42, 59.47],
  ]),
  asset("estlink2", "Estlink 2", "power", "Elering / Fingrid", 2014, "czynny", [
    [25.85, 60.3], [26.05, 59.95], [26.45, 59.55],
  ]),
  asset("fennoskan", "Fenno-Skan 1/2", "power", "Fingrid / Svenska kraftnät", 1989, "czynny", [
    [18.5, 60.45], [19.8, 60.65], [21.3, 61.1],
  ]),
  asset("nordbalt", "NordBalt", "power", "Litgrid / Svenska kraftnät", 2016, "czynny", [
    [16.1, 56.1], [17.5, 55.9], [19.5, 55.75], [21.05, 55.7],
  ]),
  asset("swepol", "SwePol Link", "power", "Svenska kraftnät / PSE", 2000, "czynny", [
    [14.9, 56.05], [15.6, 55.4], [16.4, 54.85], [16.83, 54.62],
  ]),
  asset("balticcable", "Baltic Cable", "power", "Baltic Cable AB", 1994, "czynny", [
    [13.1, 55.3], [12.8, 54.95], [12.3, 54.6], [11.5, 54.35], [10.95, 54.02],
  ]),
  asset("kontek", "Kontek", "power", "Energinet / 50Hertz", 1995, "czynny", [
    [12.05, 54.55], [12.15, 54.25],
  ]),
  asset("bp-export", "Kabel eksportowy MFW (przykład)", "power", "operator MFW", 2026, "czynny", [
    [17.95, 54.98], [17.8, 54.8],
  ]),

  // ── Kable telekomunikacyjne ─────────────────────────────────────
  asset("clion1", "C-Lion1", "telecom", "Cinia", 2016, "czynny", [
    [24.9, 60.12], [24.0, 59.75], [22.5, 59.35], [20.8, 58.7], [19.8, 57.8], [19.0, 56.6],
    [17.5, 55.8], [16.0, 55.2], [14.5, 54.75], [13.4, 54.78], [12.3, 54.5], [12.1, 54.2],
  ]),
  asset("bcs", "BCS East-West Interlink", "telecom", "Arelion", 1997, "czynny", [
    [21.0, 56.05], [20.0, 56.7], [18.95, 57.4],
  ]),
  asset("fi-ee-tel", "Kabel telekom. FI–EE", "telecom", "operator telekom.", 2008, "czynny", [
    [25.8, 60.32], [25.9, 59.62],
  ]),
  asset("se-ee-tel", "Kabel telekom. SE–EE", "telecom", "operator telekom.", 2011, "czynny", [
    [19.35, 59.42], [21.5, 59.5], [22.8, 59.45], [24.2, 59.48],
  ]),

  // ── Rurociągi ───────────────────────────────────────────────────
  asset("balticconnector", "Balticconnector", "gas", "Gasgrid Finland / Elering", 2019, "czynny", [
    [24.0, 60.0], [24.1, 59.7], [24.05, 59.38],
  ]),
  asset("balticpipe", "Baltic Pipe", "gas", "Energinet / GAZ-SYSTEM", 2022, "czynny", [
    [12.55, 55.15], [13.5, 54.95], [14.4, 54.6], [15.07, 54.12],
  ]),
  asset("nordstream", "Nord Stream 1 i 2", "gas", "Nord Stream AG", 2011, "nieczynny (uszkodzony 09.2022)", [
    [27.9, 60.35], [26.6, 60.05], [25.0, 59.9], [23.6, 59.7], [22.2, 59.35], [20.6, 58.6],
    [19.9, 57.6], [19.3, 56.5], [17.0, 55.6], [15.4, 54.92], [14.4, 54.55], [13.9, 54.3],
    [13.75, 54.2], [13.65, 54.15],
  ], true),
];

export const assetById: Record<string, Asset> = Object.fromEntries(ASSETS.map((a) => [a.id, a]));
