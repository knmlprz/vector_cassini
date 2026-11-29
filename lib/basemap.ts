/**
 * Podkłady mapy.
 *
 * "bathy": batymetria EMODnet (UE) przemalowana w przeglądarce na ciemną paletę.
 * Każdy kafelek jest przeliczany raz (canvas + tablica LUT), więc zoom i przesuwanie
 * nie kosztują nic ponad zwykłe kafelki.
 * "vector": kontur lądu z Natural Earth z public/basemap/ — działa zawsze, także bez sieci.
 *
 * Build offline (NEXT_PUBLIC_OFFLINE=1, `npm run build:offline`): żadnych zapytań poza własny serwer.
 * Batymetria idzie wtedy z kafli lokalnych (scripts/fetch_basemap.py --tiles), etykiety z places.geojson,
 * a Sentinel-2 (tylko online) znika z listy.
 */
import L from "leaflet";

export const OFFLINE = process.env.NEXT_PUBLIC_OFFLINE === "1";
/** Maks. zoom kafli lokalnych; musi odpowiadać --max-zoom w scripts/fetch_basemap.py. */
export const OFFLINE_TILE_MAX_ZOOM = 8;
/** Obszar kafli lokalnych (BBOX w scripts/fetch_basemap.py): poza nim nie prosimy o kafle. */
const OFFLINE_TILE_BOUNDS = L.latLngBounds([52.0, 7.0], [67.0, 33.0]);

export type BasemapId = "bathy" | "satellite" | "graphite" | "vector";

const ALL_BASEMAPS: { id: BasemapId; label: string; source: string }[] = [
  { id: "bathy", label: "Bathymetry", source: OFFLINE ? `EMODnet Bathymetry (EU) · local tiles up to zoom ${OFFLINE_TILE_MAX_ZOOM}` : "EMODnet Bathymetry (EU)" },
  { id: "satellite", label: "Sentinel-2", source: "Sentinel-2 cloudless · EOX (Copernicus) · requires internet" },
  { id: "graphite", label: "Graphite", source: "EMODnet Bathymetry (EU) · graphite palette" },
  { id: "vector", label: "Vector", source: "Natural Earth (land outline) · works offline" },
];
export const BASEMAPS = ALL_BASEMAPS.filter((b) => !(OFFLINE && b.id === "satellite"));
/** Podkład zapasowy, gdy kafle się nie ładują (brak sieci albo brak kafli lokalnych). */
export const FALLBACK_BASEMAP: BasemapId = "vector";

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
    img.src = OFFLINE
      ? `/basemap/tiles/emodnet/${coords.z}/${coords.x}/${coords.y}.png`
      : `https://tiles.emodnet-bathymetry.eu/2020/baselayer/web_mercator/${coords.z}/${coords.x}/${coords.y}.png`;
    return tile;
  },
});

const COMMON = { updateWhenZooming: false, keepBuffer: 6 } as const;

// ── warstwy wektorowe z public/basemap/ (ładowane przy pierwszym dodaniu do mapy) ──
const geoCache = new Map<string, Promise<GeoJSON.FeatureCollection>>();
function getGeo(url: string): Promise<GeoJSON.FeatureCollection> {
  let p = geoCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return r.json() as Promise<GeoJSON.FeatureCollection>;
    });
    p.catch(() => geoCache.delete(url));
    geoCache.set(url, p);
  }
  return p;
}

function lazyGeoLayer(url: string, fill: (g: L.LayerGroup, map: L.Map, fc: GeoJSON.FeatureCollection) => void, attribution?: string) {
  const g = L.layerGroup([], { attribution } as L.LayerOptions);
  let state: "idle" | "loading" | "done" = "idle";
  g.on("add", (e) => {
    const map = (e.target as L.LayerGroup & { _map?: L.Map })._map;
    if (state !== "idle" || !map) return;
    state = "loading";
    getGeo(url)
      .then((fc) => {
        fill(g, map, fc);
        state = "done";
      })
      .catch((err) => {
        state = "idle";
        console.error("[basemap]", err);
      });
  });
  return g;
}

/** Kontur lądu (Natural Earth 1:10m) we własnym panelu pod danymi; morze = tło kontenera mapy. */
function landLayer(): L.Layer {
  return lazyGeoLayer(
    "/basemap/land.geojson",
    (g, map, fc) => {
      if (!map.getPane("basemapVector")) map.createPane("basemapVector").style.zIndex = "250";
      L.geoJSON(fc, {
        pane: "basemapVector",
        interactive: false,
        style: { color: "#3a4b60", weight: 1, fillColor: "#1c2430", fillOpacity: 1 },
      }).addTo(g);
    },
    'Land: <a href="https://www.naturalearthdata.com/">Natural Earth</a>',
  );
}

/** Etykiety miejscowości (Natural Earth) zamiast kafli Esri: działają bez sieci. */
function placesLayer(): L.Layer {
  return lazyGeoLayer("/basemap/places.geojson", (g, _map, fc) => {
    for (const f of fc.features) {
      if (f.geometry.type !== "Point") continue;
      const [lon, lat] = f.geometry.coordinates;
      const { name, rank } = f.properties as { name: string; rank: number };
      L.marker([lat, lon], {
        pane: "labels",
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ className: "", html: `<div class="place-label${rank <= 3 ? " major" : ""}">${name}</div>`, iconSize: [0, 0] }),
      }).addTo(g);
    }
  });
}

/** Zwraca warstwy podkładu (pierwsza = podkład właściwy) i etykiet (panel „labels”, nad statkami, z halo). */
export function makeBasemap(id: BasemapId): L.Layer[] {
  const labels =
    OFFLINE || id === "vector"
      ? placesLayer()
      : L.tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
          { ...COMMON, maxZoom: 16, maxNativeZoom: 16, pane: "labels", opacity: id === "satellite" ? 0.9 : 0.85 },
        );
  // build offline nie ma Sentinel-2 (tylko online): zamiast niego podkład wektorowy
  if (id === "vector" || (OFFLINE && id === "satellite")) return [landLayer(), labels];
  if (id === "bathy" || id === "graphite") {
    const base = new (BathyLayer as unknown as new (o: L.GridLayerOptions & { palette: BathyId }) => L.GridLayer)({
      ...COMMON,
      palette: id,
      maxZoom: 16,
      maxNativeZoom: OFFLINE ? OFFLINE_TILE_MAX_ZOOM : 13,
      ...(OFFLINE ? { bounds: OFFLINE_TILE_BOUNDS } : {}),
      attribution: `Bathymetry: <a href="https://emodnet.ec.europa.eu/en/bathymetry">EMODnet</a>${OFFLINE ? " · labels: Natural Earth" : " · labels: Esri"}`,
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
  vector: "#0a1622",
};
