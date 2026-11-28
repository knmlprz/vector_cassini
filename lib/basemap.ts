/**
 * Podkłady mapy.
 *
 * "bathy": batymetria EMODnet (UE) przemalowana w przeglądarce na ciemną paletę.
 * Każdy kafelek jest przeliczany raz (canvas + tablica LUT), więc zoom i przesuwanie
 * nie kosztują nic ponad zwykłe kafelki.
 */
import L from "leaflet";

export type BasemapId = "bathy" | "satellite" | "graphite";

export const BASEMAPS: { id: BasemapId; label: string; source: string }[] = [
  { id: "bathy", label: "Batymetria", source: "EMODnet Bathymetry (UE)" },
  { id: "satellite", label: "Sentinel-2", source: "Sentinel-2 cloudless · EOX (Copernicus)" },
  { id: "graphite", label: "Grafit", source: "EMODnet Bathymetry (UE) · paleta grafitowa" },
];

export const isBasemapId = (v: unknown): v is BasemapId => BASEMAPS.some((b) => b.id === v);

type RGB = [number, number, number];
type Stop = [number, RGB];

type BathyId = "bathy" | "graphite";
interface Palette {
  /** głębia → płycizna (wejście: kanał R kafelka EMODnet, niższy = głębiej) */
  sea: Stop[];
  /** ląd: cieniowanie rzeźby z jasności kafelka */
  land: Stop[];
}

const PALETTES: Record<BathyId, Palette> = {
  bathy: {
    sea: [
      [0, [5, 12, 23]],
      [0.45, [9, 27, 46]],
      [0.8, [17, 54, 76]],
      [1, [30, 82, 101]],
    ],
    land: [
      [0, [13, 15, 19]],
      [1, [46, 50, 57]],
    ],
  },
  graphite: {
    sea: [
      [0, [9, 10, 12]],
      [0.45, [17, 19, 22]],
      [0.8, [29, 32, 37]],
      [1, [46, 50, 57]],
    ],
    land: [
      [0, [30, 31, 33]],
      [1, [64, 65, 68]],
    ],
  },
};

const css = ([r, g, b]: RGB) => `rgb(${r},${g},${b})`;
/** Gradient do legendy głębokości (tylko podkłady z batymetrią). */
export const BATHY_LEGEND: Partial<Record<BasemapId, string>> = Object.fromEntries(
  (Object.keys(PALETTES) as BathyId[]).map((id) => [id, `linear-gradient(90deg,${PALETTES[id].sea.map(([, c]) => css(c)).join(",")})`]),
);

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
const LUTS = Object.fromEntries(
  (Object.keys(PALETTES) as BathyId[]).map((id) => [id, { sea: lut(PALETTES[id].sea, 168, 62), land: lut(PALETTES[id].land, 150, 80) }]),
) as Record<BathyId, { sea: Uint8ClampedArray; land: Uint8ClampedArray }>;

function recolor(data: Uint8ClampedArray, { sea: SEA_LUT, land: LAND_LUT }: { sea: Uint8ClampedArray; land: Uint8ClampedArray }) {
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
        recolor(d.data, LUTS[(this.options as { palette?: BathyId }).palette ?? "bathy"]);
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
  if (id === "bathy" || id === "graphite") {
    const base = new (BathyLayer as unknown as new (o: L.GridLayerOptions & { palette: BathyId }) => L.GridLayer)({
      ...COMMON,
      palette: id,
      maxZoom: 16,
      maxNativeZoom: 13,
      attribution: 'Batymetria: <a href="https://emodnet.ec.europa.eu/en/bathymetry">EMODnet</a> · etykiety: Esri',
    });
    return [base, labels];
  }
  // satellite
  const base = L.tileLayer("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg", {
    ...COMMON,
    maxZoom: 16,
    maxNativeZoom: 14,
    attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (modified Copernicus Sentinel data 2023)',
  });
  return [base, labels];
}

export const BASEMAP_BG: Record<BasemapId, string> = {
  bathy: "#0c1a2a",
  satellite: "#0b1830",
  graphite: "#14161a",
};
