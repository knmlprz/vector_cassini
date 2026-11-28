/**
 * Podkłady mapy.
 *
 * "bathy": batymetria EMODnet (UE) przemalowana w przeglądarce na ciemną paletę.
 * Każdy kafelek jest przeliczany raz (canvas + tablica LUT), więc zoom i przesuwanie
 * nie kosztują nic ponad zwykłe kafelki.
 */
import L from "leaflet";

export type BasemapId = "bathy" | "satellite" | "dark";

export const BASEMAPS: { id: BasemapId; label: string; source: string }[] = [
  { id: "bathy", label: "Batymetria", source: "EMODnet Bathymetry (UE)" },
  { id: "satellite", label: "Sentinel-2", source: "Sentinel-2 cloudless · EOX (Copernicus)" },
  { id: "dark", label: "Ciemna", source: "Esri Dark Gray" },
];

type RGB = [number, number, number];
type Stop = [number, RGB];

// głębia → płycizna (wejście: kanał R kafelka EMODnet, niższy = głębiej)
const SEA: Stop[] = [
  [0, [5, 12, 23]],
  [0.45, [9, 27, 46]],
  [0.8, [17, 54, 76]],
  [1, [30, 82, 101]],
];
// ląd: cieniowanie rzeźby z jasności kafelka
const LAND: Stop[] = [
  [0, [13, 15, 19]],
  [1, [46, 50, 57]],
];

function ramp(stops: Stop[], t: number): RGB {
  t = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1) {
      const f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
    }
  }
  return stops[stops.length - 1][1];
}

function lut(stops: Stop[], from: number, span: number) {
  const out = new Uint8ClampedArray(256 * 3);
  for (let v = 0; v < 256; v++) {
    const c = ramp(stops, (v - from) / span);
    out[v * 3] = c[0];
    out[v * 3 + 1] = c[1];
    out[v * 3 + 2] = c[2];
  }
  return out;
}
const SEA_LUT = lut(SEA, 168, 62);
const LAND_LUT = lut(LAND, 150, 80);

function recolor(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    let k: number;
    let tbl: Uint8ClampedArray;
    if (b - r > 12) {
      k = r * 3;
      tbl = SEA_LUT;
    } else {
      k = (((r + g + b) / 3) | 0) * 3;
      tbl = LAND_LUT;
    }
    data[i] = tbl[k];
    data[i + 1] = tbl[k + 1];
    data[i + 2] = tbl[k + 2];
    data[i + 3] = 255;
  }
}

const BathyLayer = L.GridLayer.extend({
  createTile(coords: L.Coords, done: L.DoneCallback) {
    const tile = document.createElement("canvas");
    tile.width = 256;
    tile.height = 256;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      const ctx = tile.getContext("2d", { willReadFrequently: true });
      if (!ctx) return done(undefined, tile);
      ctx.drawImage(img, 0, 0);
      try {
        const d = ctx.getImageData(0, 0, 256, 256);
        recolor(d.data);
        ctx.putImageData(d, 0, 0);
      } catch {
        /* brak CORS — zostaw oryginał */
      }
      done(undefined, tile);
    };
    img.onerror = () => done(new Error("tile"), tile);
    img.src = `https://tiles.emodnet-bathymetry.eu/2020/baselayer/web_mercator/${coords.z}/${coords.x}/${coords.y}.png`;
    return tile;
  },
});

const COMMON = { updateWhenZooming: false, keepBuffer: 6 } as const;

/** Zwraca warstwy podkładu (pod spodem) i etykiet (nad podkładem, pod danymi). */
export function makeBasemap(id: BasemapId): L.Layer[] {
  const labels = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    { ...COMMON, maxZoom: 16, maxNativeZoom: 16, pane: "labels", opacity: id === "satellite" ? 0.8 : 0.55 },
  );
  if (id === "bathy") {
    const base = new (BathyLayer as unknown as new (o: L.GridLayerOptions) => L.GridLayer)({
      ...COMMON,
      maxZoom: 16,
      maxNativeZoom: 13,
      attribution: 'Batymetria: <a href="https://emodnet.ec.europa.eu/en/bathymetry">EMODnet</a> · etykiety: Esri',
    });
    return [base, labels];
  }
  if (id === "satellite") {
    const base = L.tileLayer("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg", {
      ...COMMON,
      maxZoom: 16,
      maxNativeZoom: 14,
      attribution:
        '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (modified Copernicus Sentinel data 2023)',
    });
    return [base, labels];
  }
  const base = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    { ...COMMON, maxZoom: 16, attribution: "Esri, HERE, Garmin, &copy; OpenStreetMap" },
  );
  return [base, labels];
}

export const BASEMAP_BG: Record<BasemapId, string> = {
  bathy: "#0c1a2a",
  satellite: "#0b1830",
  dark: "#232427",
};
