/**
 * Źródła danych dla ekranu /limitations — lustro sekcji „Sources” w README.md (tam jest wersja wiążąca).
 * Zmieniając źródło, zmień oba miejsca. nonCommercial = licencja wyklucza użycie komercyjne.
 */
export interface SourceRow {
  name: string;
  url: string;
  usedFor: string;
  license: string;
  nonCommercial?: boolean;
  /** Klucz w manifest.json → sources (data pobrania), jeśli jest. */
  manifestKey?: string;
}

export const DATA_SOURCES: SourceRow[] = [
  { name: "EMODnet Bathymetry (DTM)", url: "https://emodnet.ec.europa.eu/en/bathymetry", usedFor: "Depth and anchor reach", license: "Free use with attribution", manifestKey: "seabed" },
  { name: "EMODnet Human Activities", url: "https://emodnet.ec.europa.eu/en/human-activities", usedFor: "Cable and pipeline routes (DE), wind farms, platforms, ports", license: "Free use with attribution", manifestKey: "traps" },
  { name: "HELCOM Map and Data Service", url: "https://maps.helcom.fi/website/mapservice/", usedFor: "Cables and pipelines from Polish Maritime Office permits", license: "With attribution (HELCOM, Polish Maritime Offices)" },
  { name: "OpenStreetMap / OpenSeaMap (Overpass API)", url: "https://www.openstreetmap.org/copyright", usedFor: "Estlink 2 route; anchorages, fairways, TSS", license: "ODbL" },
  { name: "TeleGeography Submarine Cable Map", url: "https://www.submarinecablemap.com/", usedFor: "Telecom cable routes (schematic): C-Lion1, BCS, NordBalt", license: "CC BY-NC-SA 3.0", nonCommercial: true },
  { name: "Copernicus Sentinel-1 (CDSE catalogue)", url: "https://dataspace.copernicus.eu/", usedFor: "Radar passes in benchmark and demo-day windows", license: "Copernicus: free and open (contains modified Copernicus Sentinel data)", manifestKey: "sar_passes" },
  { name: "Microsoft Planetary Computer (Sentinel-1 GRD COG)", url: "https://planetarycomputer.microsoft.com/dataset/sentinel-1-grd", usedFor: "Ship-echo detection on scene subsets", license: "Copernicus data free and open; Planetary Computer terms of use", manifestKey: "sar_detections" },
  { name: "Microsoft Planetary Computer (Sentinel-2 L2A COG)", url: "https://planetarycomputer.microsoft.com/dataset/sentinel-2-l2a", usedFor: "Post-incident optical context in Forensics: Yi Peng 3 at its reported Kattegat anchorage", license: "Copernicus data free and open; Planetary Computer terms of use", manifestKey: "optical_context" },
  { name: "Copernicus Marine Service, Baltic wave model", url: "https://marine.copernicus.eu/", usedFor: "Sea state: sensor blind spots", license: "Free, cite “E.U. Copernicus Marine Service Information”", manifestKey: "sea_state" },
  { name: "aisstream.io", url: "https://aisstream.io", usedFor: "AIS stream recorded by the team (no history kept by the service)", license: "Service terms of use" },
  { name: "Public reporting (news, operators, Wikipedia)", url: "https://en.wikipedia.org/wiki/2024_Estlink_2_incident", usedFor: "Reconstructed benchmark tracks and failure times (docs/benchmarks/SOURCES.md)", license: "Facts paraphrased with citation", manifestKey: "benchmarks" },
  { name: "Sentinel-2 cloudless 2023 by EOX", url: "https://s2maps.eu/", usedFor: "“Sentinel-2” basemap (online only)", license: "CC BY-NC-SA 4.0", nonCommercial: true },
  { name: "Natural Earth 1:10m", url: "https://www.naturalearthdata.com/", usedFor: "Offline vector basemap and place labels", license: "Public domain" },
  { name: "Esri World Dark Gray Reference", url: "https://www.arcgis.com/home/item.html?id=a284a9b99b3446a3910d4144a50990f6", usedFor: "Labels on online basemaps", license: "Esri terms" },
];
