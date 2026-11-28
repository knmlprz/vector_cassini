/**
 * Infrastruktura na dnie używana przez scenariusze demo. Przebiegi są PRZYBLIŻONE,
 * chyba że obiekt ma `source` (np. Estlink 2 — trasa z OpenStreetMap).
 * Trasy ze źródeł (EMODnet) są w osobnej warstwie: lib/data/seabed.ts. Obiekty, które EMODnet
 * już pokrywa (Nord Stream, Baltic Cable, Kontek), zostały stąd usunięte, żeby nie dublować tras.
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
  source?: string,
): Asset {
  const line = coords.map(toLL);
  let lengthKm = 0;
  for (let i = 1; i < line.length; i++) lengthKm += distKm(line[i - 1], line[i]);
  return { id, name, kind, operator, year, status, inactive, line, lengthKm, source };
}

export const ASSETS: Asset[] = [
  // ── Kable energetyczne ──────────────────────────────────────────
  asset("estlink1", "Estlink 1", "power", "Elering / Fingrid", 2006, "czynny", [
    [24.55, 60.08], [24.5, 59.75], [24.42, 59.47],
  ]),
  // Trasa z OpenStreetMap (way 265086462 „HVDC Estlink 2”, uproszczona do ~200 m), Nikuviken (FI) – Aseri (EE).
  // Punkty końcowe zgodne z Fingrid; generuje scripts/fetch_seabed_data.py (źródło OSM) — tu kopia dla scenariuszy.
  asset("estlink2", "Estlink 2", "power", "Elering / Fingrid", 2014, "czynny", [
    [25.5281, 60.2930], [25.5307, 60.2913], [25.5314, 60.2799], [25.5127, 60.2632], [25.5038, 60.2483],
    [25.4617, 60.2272], [25.4367, 60.2201], [25.4340, 60.2071], [25.4232, 60.1934], [25.4043, 60.1834],
    [25.3938, 60.1735], [25.3829, 60.1694], [25.3801, 60.1640], [25.3986, 60.1516], [25.4723, 60.1452],
    [25.4946, 60.1383], [25.5204, 60.1152], [25.5255, 60.0998], [25.5326, 60.0962], [25.5628, 60.0650],
    [25.6131, 60.0527], [25.6160, 60.0443], [25.6807, 60.0243], [25.7599, 60.0088], [25.7774, 60.0007],
    [25.8063, 59.9996], [25.8926, 59.9845], [25.9815, 59.9731], [25.9951, 59.9665], [26.0801, 59.9557],
    [26.1014, 59.9514], [26.0992, 59.9485], [26.1027, 59.9510], [26.3984, 59.9002], [26.6167, 59.6967],
    [26.9151, 59.4863], [26.9477, 59.4569], [26.9495, 59.4409], [26.9451, 59.4372],
  ], false, "OpenStreetMap (© współtwórcy OSM, ODbL)"),
  asset("fennoskan", "Fenno-Skan 1/2", "power", "Fingrid / Svenska kraftnät", 1989, "czynny", [
    [18.5, 60.45], [19.8, 60.65], [21.3, 61.1],
  ]),
  asset("nordbalt", "NordBalt", "power", "Litgrid / Svenska kraftnät", 2016, "czynny", [
    [16.1, 56.1], [17.5, 55.9], [19.5, 55.75], [21.05, 55.7],
  ]),
  asset("swepol", "SwePol Link", "power", "Svenska kraftnät / PSE", 2000, "czynny", [
    [14.9, 56.05], [15.6, 55.4], [16.4, 54.85], [16.83, 54.62],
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
];

export const assetById: Record<string, Asset> = Object.fromEntries(ASSETS.map((a) => [a.id, a]));
