"use client";

import L from "leaflet";
import { useEffect, useRef, type MutableRefObject } from "react";
import { BASEMAP_BG, makeBasemap, type BasemapId } from "@/lib/basemap";
import {
  TRAP_COLOR, TRAP_LABEL, groupPasses, orbitLabel, passesInWindows, satShort, seaStateCells, seaStateGridTime, trapSourceShort,
  windowLabel, type Trap,
} from "@/lib/data/context";
import type { SeabedLine } from "@/lib/data/seabed";
import type { Snapshot } from "@/lib/data/snapshot";
import { nearestOnParts, type LL } from "@/lib/geo";
import {
  ASSET_COLOR,
  ASSET_KIND_LABEL,
  ROUTE_QUALITY_LABEL,
  SEABED_COLOR,
  SEABED_KIND_LABEL,
  SEABED_STATE_LABEL,
  SAR_ECHO_COLOR,
  SAR_ECHO_LABEL,
  SAR_RESULT_LABEL,
  SHIP_COLOR,
  hsColor,
  riskLevel,
  satLabel,
} from "@/lib/labels";
import { echoClass } from "@/lib/data/sar";
import { H, MIN, f1, fmtDayMonth, fmtUTC } from "@/lib/time";
import { stateAt } from "@/lib/track";
import type { Asset, Incident, Ship, ShipState, TrackPoint } from "@/lib/types";

export interface Layers {
  ships: boolean;
  cables: boolean;
  pipes: boolean;
  /** Infrastruktura z danych źródłowych (EMODnet, HELCOM, TeleGeography) — public/data/cables.geojson */
  seabed: boolean;
  /** Pułapki — public/data/traps.geojson */
  traps: boolean;
  /** Prawdziwe przeloty Sentinel-1 z katalogu CDSE — public/data/sar_passes.json */
  sar: boolean;
  /** Siatka Hs z Copernicus Marine — public/data/sea_state.json (domyślnie wyłączona) */
  waves: boolean;
  /** Echa Sentinel-1 z chwili snapshotu dopasowane do AIS — public/data/sar_detections.json */
  sarEchoes: boolean;
}

export interface RenderState {
  selectedId: string | null;
  followId: string | null;
  preview: Incident | null;
  trailFrom: number | null;
  panelOpen: boolean;
  /** Okna z config/windows.json, których przeloty SAR i siatkę Hs pokazuje mapa (oś czasu albo podgląd incydentu). */
  windowIds: string[];
  /** Statki widoczne na mapie (filtr chronionego obiektu / wyniki trybu śledczego); null = wszystkie. Zmiana = nowy obiekt. */
  visibleIds: Set<string> | null;
  /** Obiekty podświetlone poza podglądem (wybrany chroniony obiekt). */
  highlight: string[] | null;
  /** Odcinek w trybie śledczym (linie [lat, lon]) i pierwszy punkt wyboru dwoma kliknięciami. */
  segment: LL[][] | null;
  segmentPick: LL | null;
}

export interface MapApi {
  render(t: number, s: RenderState): void;
  flyToShip(id: string, t: number, zoom: number, duration?: number): Promise<void>;
  flyToIncident(inc: Incident): Promise<void>;
  /** Kadr na linie (odcinek kabla w trybie śledczym). */
  flyToLines(lines: LL[][]): void;
  zoom(): number;
  /** Podświetla statek (kursor nad wierszem Triage); null zdejmuje podświetlenie. */
  hoverShip(id: string | null): void;
  /** Kadr na punkt (echo Sentinel-1 z karty dark vessel), z miejscem na panel po prawej. */
  flyToPoint(ll: LL, zoom: number): Promise<void>;
}

interface Props {
  snapshot: Snapshot;
  layers: Layers;
  basemap: BasemapId;
  apiRef: MutableRefObject<MapApi | null>;
  onShipClick: (id: string) => void;
  /** Kliknięcie w echo Sentinel-1 bez AIS (id karty dark vessel). */
  onDarkClick: (id: string) => void;
  onMapClick: (ll: LL) => void;
  /** Kliknięcie w chroniony obiekt (wybór kabla w trybie śledczym). */
  onAssetClick: (id: string, ll: LL) => void;
  onUserPan: () => void;
  /** Kafle podkładu się nie ładują (brak sieci albo brak kafli lokalnych). */
  onBasemapFail: (id: BasemapId) => void;
}

// Canvas Leafleta planuje przerysowanie w requestAnimationFrame. Gdy mapa zostanie usunięta (map.remove()
// przy ponownym montowaniu w React StrictMode), zaplanowana klatka potrafi trafić na renderer bez kontekstu 2D
// (_destroyContainer kasuje _ctx) i rzuca „Cannot read properties of undefined (reading 'save')”.
// Renderer bez kontekstu nie ma czego rysować, więc takie przerysowanie pomijamy.
const SafeCanvas = L.Canvas.extend({
  _redraw(this: L.Canvas & { _ctx?: CanvasRenderingContext2D }) {
    if (this._ctx) (L.Canvas.prototype as unknown as { _redraw: () => void })._redraw.call(this);
  },
});
const safeCanvas = (opts: L.RendererOptions): L.Canvas => new (SafeCanvas as unknown as new (o: L.RendererOptions) => L.Canvas)(opts);

const BOUNDS = L.latLngBounds([53.0, 9.0], [66.0, 30.8]);
const INITIAL = L.latLngBounds([53.9, 10.0], [60.6, 29.0]);

const SHIP_SVG =
  '<svg class="ship-rot" viewBox="-10 -10 20 20"><path d="M0,-9 L5.2,6.5 L0,3.6 L-5.2,6.5 Z"/></svg>';

export const shipIconHtml = (s: Ship, th: Snapshot["config"]["thresholds"], extra = "") =>
  `<div class="ship-mk ${riskLevel(s.risk.score, th).cls} ${extra}" style="--c:${SHIP_COLOR[s.type]}"><span class="ship-ring"></span>${SHIP_SVG}</div>`;

const displayPos = (st: ShipState): LL => (st.ais === "on" ? [st.aLat, st.aLon] : [st.kLat, st.kLon]);

const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function assetTip(a: Asset) {
  const who = [a.operator, a.year ? `since ${a.year}` : null].filter(Boolean).join(" · ");
  return `<div class="tip-title">${esc(a.name)}</div>
  <div class="tip-row">${ASSET_KIND_LABEL[a.kind]} · ${f1(a.lengthKm)} km</div>
  ${who ? `<div class="tip-row">${esc(who)}</div>` : ""}
  <div class="tip-row ${a.inactive ? "tip-warn" : ""}">${a.inactive ? "out of service" : "in service"}</div>
  ${a.benchmark ? `<div class="tip-row">benchmark: ${esc(a.benchmark)}</div>` : ""}
  <div class="tip-row">${a.sources.map(esc).join(" · ")}</div>
  <div class="tip-note">${a.quality.map((q) => ROUTE_QUALITY_LABEL[q]).join(" · ")}${a.note ? `<br>${esc(a.note)}` : ""}</div>`;
}

function seabedTip(l: SeabedLine) {
  const kind = l.kind === "pipeline" && l.medium ? `${SEABED_KIND_LABEL.pipeline} (${l.medium.toLowerCase() === "gas" ? "gas" : esc(l.medium)})` : SEABED_KIND_LABEL[l.kind];
  return `<div class="tip-title">${l.name ? esc(l.name) : "Unnamed asset"}</div>
  <div class="tip-row">${kind} · ${f1(l.lengthKm)} km</div>
  <div class="tip-row ${l.state === "inactive" ? "tip-warn" : ""}">${SEABED_STATE_LABEL[l.state]}</div>
  <div class="tip-row">${esc(l.source)}</div>
  <div class="tip-note">${ROUTE_QUALITY_LABEL[l.quality]}</div>`;
}

function seabedStyle(l: SeabedLine): L.PolylineOptions {
  const dash =
    l.state === "inactive" ? "2 6" : l.state === "planned" ? "1 5" : l.kind === "telecom" ? "5 4" : undefined;
  const base = l.state === "inactive" ? 0.4 : l.quality === "schematic" ? 0.5 : 0.8;
  return {
    color: SEABED_COLOR[l.kind],
    weight: l.kind === "pipeline" ? 2 : 1.6,
    opacity: base,
    dashArray: dash,
    lineCap: dash ? "butt" : "round",
  };
}

function trapTip(t: Trap, zeroing: boolean) {
  const p = t.props;
  return `<div class="tip-title">${TRAP_LABEL[t.type][0].toUpperCase() + TRAP_LABEL[t.type].slice(1)}</div>
  ${t.name ? `<div class="tip-row" style="color:#e2e8f0">${esc(t.name)}</div>` : ""}
  <div class="tip-row">${p.area_km2 ? `${f1(p.area_km2)} km²` : "area —"}</div>
  <div class="tip-row ${zeroing ? "" : "tip-warn"}">${zeroing ? "zeroes the Cable Risk Score" : "context only, does not zero the score"}</div>
  <div class="tip-row">Source: ${esc(t.source)}</div>
  <div class="tip-row">${esc(p.license)}</div>
  <div class="tip-note">${esc(p.quality)}${p.buffered ? " · outline buffered from a point or line" : ""}${p.status_raw ? ` · ${esc(p.status_raw)}` : ""}</div>`;
}

function trapStyle(t: Trap, zeroing: boolean): L.PathOptions {
  const c = TRAP_COLOR[t.type];
  return zeroing
    ? { color: c, weight: 1, opacity: 0.7, fillColor: c, fillOpacity: 0.12 }
    : { color: c, weight: 0.6, opacity: 0.3, fillColor: c, fillOpacity: 0.03, dashArray: "3 4" };
}


function sarIcon(match: string, label?: string) {
  return L.divIcon({
    className: "",
    html: `<div class="sar-echo sar-${match}">${label ? `<span>${label}</span>` : ""}</div>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
}

type Cat = "n" | "i" | "r" | "a";
/** Dzieli listę punktów na ciągłe odcinki wg kategorii (punkty graniczne trafiają do obu). */
function splitSegs(pts: { ll: LL; cat: Cat | null }[]): Record<Cat, LL[][]> {
  const out: Record<Cat, LL[][]> = { n: [], i: [], r: [], a: [] };
  let cur: LL[] = [];
  let cat: Cat | null = null;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    if (p.cat !== cat) {
      if (cat && cur.length > 1) out[cat].push(cur);
      cur = cat && p.cat && cur.length ? [cur[cur.length - 1]] : [];
      cat = p.cat;
    }
    if (cat) cur.push(p.ll);
  }
  if (cat && cur.length > 1) out[cat].push(cur);
  return out;
}

function trackIndex(tr: TrackPoint[], t: number) {
  let lo = 0;
  let hi = tr.length - 1;
  if (t <= tr[0].t) return 0;
  if (t >= tr[hi].t) return hi;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (tr[m].t <= t) lo = m;
    else hi = m;
  }
  return lo;
}

export default function MapView({ snapshot, layers, basemap, apiRef, onShipClick, onDarkClick, onMapClick, onAssetClick, onUserPan, onBasemapFail }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const groupsRef = useRef<Record<"ships" | "trails" | "cables" | "pipes" | "seabed" | "traps" | "sarCat" | "sarEchoes" | "waves", L.LayerGroup> | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const cb = useRef({ onShipClick, onDarkClick, onMapClick, onAssetClick, onUserPan, onBasemapFail });
  cb.current = { onShipClick, onDarkClick, onMapClick, onAssetClick, onUserPan, onBasemapFail };

  useEffect(() => {
    // snapshot jest stały przez całe życie komponentu (Root montuje mapę dopiero po wczytaniu danych)
    const { ships: SHIPS, shipById, sarPasses: SAR_PASSES, assets: ASSETS } = snapshot;
    const TH = snapshot.config.thresholds;
    const el = elRef.current!;
    const map = L.map(el, {
      zoomControl: false,
      minZoom: 4,
      maxZoom: 14,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 100,
      maxBounds: BOUNDS,
      maxBoundsViscosity: 1,
      attributionControl: true,
    });
    mapRef.current = map;
    map.setView([57.5, 19.5], 6);
    const fitMin = () => {
      const z = map.getBoundsZoom(BOUNDS, true);
      map.setMinZoom(Math.max(4, Math.ceil(z * 4) / 4));
    };
    fitMin();
    const wideInit = el.clientWidth > 900;
    map.fitBounds(INITIAL, { paddingTopLeft: [wideInit ? 320 : 10, 10], paddingBottomRight: [10, 100] });
    map.on("resize", fitMin);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    map.attributionControl.setPrefix(false);
    // atrybucja źródeł zwinięta pod „ⓘ” (CSS chowa .leaflet-control-attribution bez klasy attr-open)
    const AttrToggle = L.Control.extend({
      onAdd() {
        const b = L.DomUtil.create("button", "attr-toggle");
        b.type = "button";
        b.textContent = "ⓘ";
        b.title = "Map data sources and attribution";
        b.setAttribute("aria-label", b.title);
        L.DomEvent.disableClickPropagation(b);
        L.DomEvent.on(b, "click", () => {
          const open = el.classList.toggle("attr-open");
          b.setAttribute("aria-expanded", String(open));
        });
        return b;
      },
    });
    new AttrToggle({ position: "bottomright" }).addTo(map);

    // Kolejność (zIndex): podkład + batymetria (tilePane 200) → fale 380 → infrastruktura 385 (jeden canvas:
    // pułapki, kable tła, chronione kable) → odcinek trybu śledczego 396 → obrysy SAR 398
    // → ślady statków 399 (canvas) → fokus i podgląd (overlayPane 400) → statki (markerPane 600)
    // → etykiety miejscowości 620 (z halo, nad statkami, bez zdarzeń myszy) → tooltipy (650).
    const wavesPane = map.createPane("waves");
    wavesPane.style.zIndex = "380";
    wavesPane.style.pointerEvents = "none";
    const infraPane = map.createPane("infra");
    infraPane.style.zIndex = "385";
    const labelsPane = map.createPane("labels");
    labelsPane.style.zIndex = "620";
    labelsPane.style.pointerEvents = "none";
    const assetsPane = map.createPane("assets");
    assetsPane.style.zIndex = "396";
    // nic tu nie jest klikalne, a canvas infrastruktury pod spodem musi dostawać zdarzenia myszy
    assetsPane.style.pointerEvents = "none";
    const sarCatPane = map.createPane("sarcat");
    sarCatPane.style.zIndex = "398";
    sarCatPane.style.pointerEvents = "none";
    // echa Sentinel-1: pod statkami (markerPane 600), nad śladami; klikalne
    const sarEchoPane = map.createPane("sarecho");
    sarEchoPane.style.zIndex = "590";
    const trailsPane = map.createPane("trails");
    trailsPane.style.zIndex = "399";
    trailsPane.style.pointerEvents = "none";

    // Jeden canvas na całą statyczną infrastrukturę (zamiast ~1300 ścieżek SVG): mniej DOM, jedno przerysowanie
    // i jeden odbiorca zdarzeń myszy (canvasy nałożone na siebie zasłaniałyby sobie kliknięcia).
    // padding 0.5: canvas sięga pół ekranu poza widok, więc przy przesuwaniu nie widać pustych krawędzi przed moveend.
    // tolerance: klikalność cienkich linii bez osobnych, niewidocznych linii „hit”.
    const infraRenderer = safeCanvas({ pane: "infra", padding: 0.5, tolerance: 5 });
    const trailsRenderer = safeCanvas({ pane: "trails", padding: 0.3 });

    const groups = {
      cables: L.layerGroup(),
      pipes: L.layerGroup(),
      seabed: L.layerGroup(),
      traps: L.layerGroup(),
      sarCat: L.layerGroup(),
      sarEchoes: L.layerGroup(),
      waves: L.layerGroup(),
      trails: L.layerGroup(),
      ships: L.layerGroup(),
    };
    groupsRef.current = groups;

    // ── infrastruktura ──────────────────────────────────────────
    const assetLayers = new Map<string, { glow: L.Polyline; line: L.Polyline; a: Asset }>();
    const baseStyle = (a: Asset) => ({
      glow: { color: ASSET_COLOR[a.kind], weight: a.kind === "gas" ? 10 : 8, opacity: a.inactive ? 0.05 : 0.14 },
      line: {
        color: ASSET_COLOR[a.kind],
        weight: a.kind === "gas" ? 3 : 2,
        opacity: a.inactive ? 0.45 : 0.9,
        dashArray: a.inactive ? "2 7" : a.kind === "telecom" ? "6 5" : undefined,
      },
    });
    for (const a of ASSETS) {
      const s = baseStyle(a);
      const glow = L.polyline(a.parts, { ...s.glow, interactive: false, renderer: infraRenderer });
      const line = L.polyline(a.parts, { ...s.line, renderer: infraRenderer });
      line.bindTooltip(assetTip(a), { sticky: true, className: "vt-tip", direction: "top", offset: [0, -8] });
      line.on("click", (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        cb.current.onAssetClick(a.id, [e.latlng.lat, e.latlng.lng]);
      });
      const g = a.kind === "gas" ? groups.pipes : groups.cables;
      g.addLayer(glow).addLayer(line);
      assetLayers.set(a.id, { glow, line, a });
    }
    // ── pozostała infrastruktura ze źródeł (tło, bez przypisanego obiektu) ──
    const seabedLines: { line: L.Polyline; l: SeabedLine }[] = [];
    map.attributionControl.addAttribution("Routes: EMODnet · HELCOM · © OpenStreetMap · TeleGeography (CC BY-NC-SA)");
    for (const l of snapshot.seabed.lines) {
      const line = L.polyline(l.parts, { ...seabedStyle(l), renderer: infraRenderer });
      line.bindTooltip(seabedTip(l), { sticky: true, className: "vt-tip", direction: "top", offset: [0, -8] });
      groups.seabed.addLayer(line);
      seabedLines.push({ line, l });
    }

    // ── pułapki (traps.geojson): canvas, bo poligonów jest ponad tysiąc ──
    if (snapshot.traps.length) {
      const renderer = infraRenderer;
      const zeroing = new Set(snapshot.config.traps.zeroing_types);
      map.attributionControl.addAttribution("Normal-traffic zones: EMODnet HA · OpenSeaMap (ODbL)");
      // najpierw duże obszary kontekstu, na wierzchu pułapki zerujące
      const ordered = [...snapshot.traps].sort((a, b) => Number(zeroing.has(a.type)) - Number(zeroing.has(b.type)));
      for (const t of ordered) {
        const z = zeroing.has(t.type);
        const poly = L.polygon(t.polys, { ...trapStyle(t, z), renderer });
        // popup po kliknięciu, nie tooltip: tory i TSS pokrywają szlaki, tooltip przy każdym ruchu myszy przeszkadzałby
        poly.bindPopup(() => trapTip(t, z), { className: "vt-pop", maxWidth: 300, autoPanPadding: [40, 40] });
        groups.traps.addLayer(poly);
      }
    }

    // ── prawdziwe przeloty Sentinel-1 (sar_passes.json): osobna grupa na każde okno z config/windows.json ──
    const sarByWindow = new Map<string, L.LayerGroup>();
    if (snapshot.sarCatalog) {
      const cat = snapshot.sarCatalog;
      map.attributionControl.addAttribution("Contains modified Copernicus Sentinel data 2023–2026 (CDSE)");
      for (const w of cat.windows) {
        const g = L.layerGroup();
        for (const pass of groupPasses(passesInWindows(cat, [w.id]))) {
          for (const sc of pass.scenes)
            for (const poly of sc.polys)
              g.addLayer(
                L.polygon(poly, {
                  pane: "sarcat", interactive: false, color: "#67e8f9", weight: 1, opacity: 0.7, dashArray: "2 5",
                  fillColor: "#67e8f9", fillOpacity: 0.04,
                }),
              );
          const pts = pass.scenes.flatMap((p) => p.polys.flat());
          const top = pts.reduce((a, b) => (b[0] > a[0] ? b : a));
          const when = `${fmtDayMonth(pass.t)} ${fmtUTC(pass.t, false)} UTC`;
          const m = L.marker(top, {
            pane: "sarcat", keyboard: false,
            icon: L.divIcon({ className: "", html: `<div class="sar-label sar-label-real">${satShort(pass.sat)} · ${when}</div>`, iconSize: [0, 0] }),
          });
          m.bindPopup(
            `<div class="tip-title">Sentinel-1 pass · ${satShort(pass.sat)}</div>
            <div class="tip-row" style="color:#e2e8f0">${when}</div>
            <div class="tip-row">Orbit: ${orbitLabel(pass.orbit)} · relative orbit ${pass.scenes[0].relOrbit}</div>
            <div class="tip-row">${pass.scenes.length} scene${pass.scenes.length > 1 ? "s" : ""} (IW GRD) · ${Math.round(Math.max(...pass.scenes.map((sc) => sc.cover)) * 100)}% of window AOI</div>
            <div class="tip-row">Window: ${esc(windowLabel(w))}</div>
            <div class="tip-row">Source: Copernicus Sentinel-1 · CDSE catalogue</div>
            <div class="tip-note">${pass.scenes.map((sc) => esc(sc.name)).join("<br>")}</div>`,
            { className: "vt-pop", maxWidth: 340 },
          );
          g.addLayer(m);
        }
        sarByWindow.set(w.id, g);
      }
    }

    // ── echa Sentinel-1 z chwili snapshotu (sar_detections.json): echo ↔ pozycja AIS w chwili zdjęcia ──
    if (snapshot.sar && snapshot.sar.scenes.length) {
      const sd = snapshot.sar;
      const darkIds = new Set(sd.darkCards.map((c) => c.id));
      const seenBox = new Set<string>();
      for (const sc of sd.scenes) {
        const when = `${fmtDayMonth(sc.t)} ${fmtUTC(sc.t, false)} UTC`;
        const sat = satLabel(sc.platform);
        const key = sc.bbox.join(",");
        if (!seenBox.has(key)) {
          seenBox.add(key);
          const [x0, y0, x1, y1] = sc.bbox;
          const partial = sc.reception === "partial";
          const r = L.rectangle([[y0, x0], [y1, x1]], {
            pane: "sarcat", interactive: false, color: partial ? "#f59e0b" : "#e2e8f0", weight: 1, opacity: 0.55, dashArray: "6 6", fill: false,
          });
          groups.sarEchoes.addLayer(r);
          groups.sarEchoes.addLayer(
            L.marker([y1, x0], {
              pane: "sarcat", keyboard: false, interactive: false,
              icon: L.divIcon({
                className: "",
                html: `<div class="sar-label sar-label-real">${sat} radar subset · ${when}${partial ? " · AIS reception partial" : ""}</div>`,
                iconSize: [0, 0],
              }),
            }),
          );
        }
        for (const e of sc.echoes) {
          const k = echoClass(e.result);
          const col = SAR_ECHO_COLOR[k];
          const ship = e.vesselId ? shipById[e.vesselId] : undefined;
          if (k === "matched" && e.aisAt) {
            groups.sarEchoes.addLayer(L.polyline([[e.lat, e.lon], e.aisAt], { pane: "sarecho", interactive: false, color: col, weight: 1.5, opacity: 0.9, dashArray: "2 3" }));
            groups.sarEchoes.addLayer(L.circleMarker(e.aisAt, { pane: "sarecho", interactive: false, radius: 2, stroke: false, fillColor: col, fillOpacity: 1 }));
          }
          const cm = L.circleMarker([e.lat, e.lon], {
            pane: "sarecho", radius: k === "dark" ? 7 : k === "matched" ? 6 : 4, color: col, weight: k === "dark" ? 2.5 : 1.5,
            fillColor: col, fillOpacity: k === "dark" ? 0.25 : 0.08, dashArray: k === "unexplained" ? "2 2" : undefined,
          });
          const head = k === "matched" && ship ? esc(ship.name) : SAR_ECHO_LABEL[k];
          cm.bindTooltip(
            `<div class="tip-title">${head}</div>
            <div class="tip-row" style="color:#e2e8f0">${sat} · ${when}</div>
            <div class="tip-row">Echo ~${e.lengthM} m (rough) · peak ${e.peakDb.toFixed(1)} dB</div>
            <div class="tip-row">${esc(SAR_RESULT_LABEL[e.result] ?? e.result)}${e.offsetM != null && k === "matched" ? ` · ${e.offsetM} m from AIS` : ""}</div>
            ${k === "dark" ? `<div class="tip-note">Candidate for review: click for the radar image.</div>` : ""}
            ${k === "matched" && ship ? `<div class="tip-note">Click to open the vessel card.</div>` : ""}`,
            { className: "vt-tip", direction: "top", offset: [0, -6] },
          );
          if (k === "matched" && ship) cm.on("click", () => cb.current.onShipClick(ship.id));
          else if (k === "dark" && darkIds.has(`dark-${e.id}`)) cm.on("click", () => cb.current.onDarkClick(`dark-${e.id}`));
          groups.sarEchoes.addLayer(cm);
        }
      }
    }

    // ── stan morza (sea_state.json): siatka Hs okna, opcjonalnie ──
    const wavesByWindow = new Map<string, L.LayerGroup>();
    if (snapshot.seaState) {
      const renderer = safeCanvas({ pane: "waves", padding: 0.2 });
      for (const w of snapshot.seaState.windows) {
        const g = L.layerGroup();
        for (const c of seaStateCells(snapshot.seaState, w.id)) {
          const [a, b, cc, d] = c.bounds;
          g.addLayer(L.rectangle([[a, b], [cc, d]], { renderer, pane: "waves", interactive: false, stroke: false, fillColor: hsColor(c.hs), fillOpacity: 0.45 }));
        }
        wavesByWindow.set(w.id, g);
      }
    }
    let shownWindows = "";
    const showWindows = (ids: string[]) => {
      const key = ids.join("|");
      if (key === shownWindows) return;
      shownWindows = key;
      groups.sarCat.clearLayers();
      groups.waves.clearLayers();
      for (const id of ids) {
        const sg = sarByWindow.get(id);
        if (sg) groups.sarCat.addLayer(sg);
        const wg = wavesByWindow.get(id);
        if (wg) groups.waves.addLayer(wg);
      }
    };

    const highlightAssets = (ids: string[] | null) => {
      for (const { line, l } of seabedLines) {
        const st = seabedStyle(l);
        line.setStyle(ids ? { ...st, opacity: 0.08 } : st);
      }
      for (const { glow, line, a } of assetLayers.values()) {
        const s = baseStyle(a);
        if (!ids) {
          glow.setStyle(s.glow);
          line.setStyle(s.line);
        } else if (ids.includes(a.id)) {
          glow.setStyle({ ...s.glow, opacity: 0.4, weight: 14 });
          line.setStyle({ ...s.line, opacity: 1, weight: 3.5 });
        } else {
          glow.setStyle({ ...s.glow, opacity: 0.03 });
          line.setStyle({ ...s.line, opacity: 0.18 });
        }
      }
    };

    // ── statki ──────────────────────────────────────────────────
    interface MkEntry {
      ship: Ship;
      m: L.Marker;
      trail: L.Polyline;
      /** Ślad ma punkty (statek poza widokiem dostaje pusty ślad zamiast przeliczania). */
      trailOn: boolean;
      el: HTMLElement | null;
      inner: HTMLElement | null;
      rot: HTMLElement | null;
    }
    const markers: MkEntry[] = [];
    for (const s of SHIPS) {
      const icon = L.divIcon({ className: "ship-icon", html: shipIconHtml(s, TH), iconSize: [26, 26], iconAnchor: [13, 13] });
      const st = stateAt(s, snapshot.t);
      const m = L.marker(displayPos(st), { icon, keyboard: false, riseOnHover: true });
      m.on("click", () => cb.current.onShipClick(s.id));
      m.bindTooltip(`<b>${s.name}</b>`, { className: "vt-tip", direction: "top", offset: [0, -12] });
      const trail = L.polyline([], {
        color: SHIP_COLOR[s.type],
        weight: 1.5,
        opacity: 0.32,
        interactive: false,
        renderer: trailsRenderer,
      });
      groups.ships.addLayer(m);
      groups.trails.addLayer(trail);
      markers.push({ ship: s, m, trail, trailOn: false, el: null, inner: null, rot: null });
    }

    // ── fokus (wybrany statek) ──────────────────────────────────
    const focusG = L.layerGroup().addTo(map);
    const focusNorm = L.polyline([], { color: "#e2e8f0", weight: 2.5, opacity: 0.85, interactive: false, className: "focus" });
    const focusInc = L.polyline([], { color: "#ef4444", weight: 3.5, opacity: 0.95, interactive: false, className: "focus" });
    const focusLink = L.polyline([], { color: "#f8fafc", weight: 1.2, opacity: 0.7, dashArray: "3 5", interactive: false, className: "focus" });
    const focusLabel = L.marker([0, 0], {
      icon: L.divIcon({ className: "", html: "", iconSize: [0, 0] }),
      interactive: false,
      keyboard: false,
      zIndexOffset: -1000,
    });
    focusG.addLayer(focusNorm).addLayer(focusInc).addLayer(focusLink);
    let labelText = "";

    // ── SAR ─────────────────────────────────────────────────────
    // przykładowe przeloty z mocka tylko wtedy, gdy prawdziwego katalogu nie ma
    const sarObjs = (snapshot.sarCatalog ? [] : SAR_PASSES).map((p) => {
      const g = L.layerGroup();
      const poly = L.polygon(p.poly, {
        color: "#22d3ee",
        weight: 1,
        dashArray: "4 4",
        fillColor: "#22d3ee",
        fillOpacity: 0.05,
        interactive: false,
        className: "sar-swath",
      });
      g.addLayer(poly);
      const label = L.marker(p.poly[3], {
        icon: L.divIcon({
          className: "",
          html: `<div class="sar-label">${p.sat} · IW · ${p.synthetic ? "sample pass" : "pass"}</div>`,
          iconSize: [0, 0],
        }),
        interactive: false,
      });
      g.addLayer(label);
      const echoes: L.Marker[] = [];
      for (const d of p.detections) {
        const e = L.marker([d.lat, d.lon], { icon: sarIcon(d.match), interactive: true, keyboard: false });
        const name = d.shipId ? shipById[d.shipId].name : "unknown object";
        e.bindTooltip(
          `<div class="tip-title">Echo SAR · ${p.sat}</div><div class="tip-row">${
            d.match === "ok" ? `matches AIS: ${name}` : d.match === "dark" ? `no AIS — ${d.shipId ? `reconstruction: ${name}` : "unknown object"}` : `differs from AIS: ${name}`
          }</div>`,
          { className: "vt-tip", direction: "top" },
        );
        echoes.push(e);
        g.addLayer(e);
        if (d.match === "spoof" && d.aisLat != null && d.aisLon != null) {
          g.addLayer(
            L.polyline([[d.lat, d.lon], [d.aisLat, d.aisLon]], { color: "#a855f7", weight: 1.5, dashArray: "4 4", interactive: false }),
          );
        }
      }
      return { p, g, poly, echoes, on: false };
    });

    // ── podgląd incydentu ───────────────────────────────────────
    const pvG = L.layerGroup();
    let pv: null | {
      inc: Incident;
      prog: Record<Cat, L.Polyline>;
      marker: L.Marker;
      aisMarker: L.Marker | null;
      sar: { hit: Incident["sar"][number]; m: L.Marker; link?: L.Polyline }[];
    } = null;
    let curPreview: Incident | null = null;

    const buildPreview = (inc: Incident | null) => {
      pvG.clearLayers();
      pv = null;
      el.classList.toggle("preview-mode", !!inc);
      highlightAssets(inc ? inc.assetIds : null);
      if (!inc) {
        map.removeLayer(pvG);
        return;
      }
      const tr = inc.track;
      const ship = shipById[inc.shipId];
      const spoof = inc.type === "AIS_SPOOF";
      L.polyline(tr.map((p) => [p.lat, p.lon] as LL), { color: "#94a3b8", weight: 2, opacity: 0.35, dashArray: "3 6", interactive: false }).addTo(pvG);
      if (spoof) {
        L.polyline(tr.map((p) => [p.aLat, p.aLon] as LL), { color: "#a855f7", weight: 2, opacity: 0.35, dashArray: "6 6", interactive: false }).addTo(pvG);
      }
      const win = tr.filter((p) => p.t >= inc.start && p.t <= inc.end).map((p) => [p.lat, p.lon] as LL);
      L.polyline(win, { color: "#ef4444", weight: 10, opacity: 0.12, interactive: false }).addTo(pvG);
      const prog: Record<Cat, L.Polyline> = {
        n: L.polyline([], { color: "#f1f5f9", weight: 3, opacity: 0.95, interactive: false }).addTo(pvG),
        i: L.polyline([], { color: "#ef4444", weight: 3.5, opacity: 1, interactive: false }).addTo(pvG),
        r: L.polyline([], { color: "#fbbf24", weight: 3, opacity: 1, dashArray: "5 6", interactive: false }).addTo(pvG),
        a: L.polyline([], { color: "#a855f7", weight: 2.5, opacity: 1, dashArray: "6 5", interactive: false }).addTo(pvG),
      };
      // punkty zdarzeń
      for (const ev of inc.events) {
        const p = tr[trackIndex(tr, ev.t)];
        const color = ev.kind === "cable" ? "#ef4444" : ev.kind === "sar" ? "#22d3ee" : ev.kind === "ais" ? "#fbbf24" : "#e2e8f0";
        L.circleMarker([p.lat, p.lon], { radius: 4.5, color: "#0b1119", weight: 1.5, fillColor: color, fillOpacity: 1 })
          .bindTooltip(ev.text, { className: "vt-tip", direction: "top" })
          .addTo(pvG);
      }
      const marker = L.marker([tr[0].lat, tr[0].lon], {
        icon: L.divIcon({ className: "", html: shipIconHtml(ship, TH, "pv is-sel"), iconSize: [26, 26], iconAnchor: [13, 13] }),
        interactive: false,
        zIndexOffset: 1000,
      }).addTo(pvG);
      const aisMarker = spoof
        ? L.marker([tr[0].aLat, tr[0].aLon], {
            icon: L.divIcon({ className: "", html: shipIconHtml(ship, TH, "pv is-ghost"), iconSize: [26, 26], iconAnchor: [13, 13] }),
            interactive: false,
          })
            .bindTooltip("AIS-reported position", { permanent: true, className: "vt-tip vt-mini", direction: "right", offset: [10, 0] })
            .addTo(pvG)
        : null;
      const sar = inc.sar.map((hit) => {
        const m = L.marker([hit.lat, hit.lon], {
          icon: sarIcon(hit.match, hit.match === "ok" ? "S1 ✓" : hit.match === "dark" ? "S1 · no AIS" : "S1 ≠ AIS"),
          interactive: false,
        });
        const link =
          hit.aisLat != null && hit.aisLon != null
            ? L.polyline([[hit.lat, hit.lon], [hit.aisLat, hit.aisLon]], { color: "#a855f7", weight: 1.5, dashArray: "3 4", interactive: false })
            : undefined;
        return { hit, m, link };
      });
      pvG.addTo(map);
      pv = { inc, prog, marker, aisMarker, sar };
    };

    const updatePreview = (t: number) => {
      if (!pv) return;
      const { inc, prog } = pv;
      const tr = inc.track;
      const idx = trackIndex(tr, t);
      const pts: { ll: LL; cat: Cat }[] = [];
      const aisPts: LL[] = [];
      const catOf = (p: TrackPoint): Cat => (p.ais === "off" ? "r" : p.t >= inc.start && p.t <= inc.end ? "i" : "n");
      for (let k = 0; k <= idx; k++) {
        pts.push({ ll: [tr[k].lat, tr[k].lon], cat: catOf(tr[k]) });
        aisPts.push([tr[k].aLat, tr[k].aLon]);
      }
      const cur = tr[idx];
      const nx = tr[Math.min(idx + 1, tr.length - 1)];
      const f = nx.t > cur.t ? Math.max(0, Math.min(1, (t - cur.t) / (nx.t - cur.t))) : 0;
      const lat = cur.lat + (nx.lat - cur.lat) * f;
      const lon = cur.lon + (nx.lon - cur.lon) * f;
      pts.push({ ll: [lat, lon], cat: catOf(cur) });
      const segs = splitSegs(pts);
      prog.n.setLatLngs(segs.n);
      prog.i.setLatLngs(segs.i);
      prog.r.setLatLngs(segs.r);
      pv.marker.setLatLng([lat, lon]);
      const mel = pv.marker.getElement();
      if (mel) {
        (mel.querySelector(".ship-rot") as HTMLElement).style.transform = `rotate(${cur.cog}deg)`;
        (mel.querySelector(".ship-mk") as HTMLElement).classList.toggle("is-recon", cur.ais === "off");
      }
      if (pv.aisMarker) {
        const aLat = cur.aLat + (nx.aLat - cur.aLat) * f;
        const aLon = cur.aLon + (nx.aLon - cur.aLon) * f;
        aisPts.push([aLat, aLon]);
        prog.a.setLatLngs(aisPts);
        const sep = Math.hypot(aLat - lat, (aLon - lon) * 0.5) > 0.004;
        pv.aisMarker.setLatLng([aLat, aLon]);
        pv.aisMarker.setOpacity(sep ? 1 : 0);
        if (sep) pv.aisMarker.openTooltip();
        else pv.aisMarker.closeTooltip();
        const ael = pv.aisMarker.getElement();
        if (ael) (ael.querySelector(".ship-rot") as HTMLElement).style.transform = `rotate(${cur.cog}deg)`;
      }
      for (const s of pv.sar) {
        const vis = t >= s.hit.t;
        if (vis && !pvG.hasLayer(s.m)) {
          pvG.addLayer(s.m);
          if (s.link) pvG.addLayer(s.link);
        } else if (!vis && pvG.hasLayer(s.m)) {
          pvG.removeLayer(s.m);
          if (s.link) pvG.removeLayer(s.link);
        }
      }
    };

    // ── tryb śledczy: wybrany odcinek ──────────────────────────
    const segG = L.layerGroup().addTo(map);
    const segGlow = L.polyline([], { color: "#fb923c", weight: 16, opacity: 0.22, interactive: false, pane: "assets" }).addTo(segG);
    const segLine = L.polyline([], { color: "#fdba74", weight: 4, opacity: 1, interactive: false, pane: "assets" }).addTo(segG);
    const segPick = L.circleMarker([0, 0], { radius: 6, color: "#0b1119", weight: 2, fillColor: "#fdba74", fillOpacity: 1, interactive: false });
    let curSegment: LL[][] | null = null;
    let curPick: LL | null = null;
    const showSegment = (seg: LL[][] | null, pick: LL | null) => {
      if (seg !== curSegment) {
        curSegment = seg;
        segGlow.setLatLngs(seg ?? []);
        segLine.setLatLngs(seg ?? []);
      }
      if (pick !== curPick) {
        curPick = pick;
        if (pick) segPick.setLatLng(pick).addTo(segG);
        else segG.removeLayer(segPick);
      }
    };

    // ── filtr statków i podświetlenie obiektu ──────────────────
    let curVisible: Set<string> | null = null;
    const applyVisible = (v: Set<string> | null) => {
      if (v === curVisible) return;
      curVisible = v;
      for (const e of markers) {
        const on = !v || v.has(e.ship.id);
        if (on && !groups.ships.hasLayer(e.m)) {
          groups.ships.addLayer(e.m);
          groups.trails.addLayer(e.trail);
        } else if (!on && groups.ships.hasLayer(e.m)) {
          groups.ships.removeLayer(e.m);
          groups.trails.removeLayer(e.trail);
        }
      }
    };
    let curHighlight = "";

    // ── kamera ──────────────────────────────────────────────────
    let flying = false;
    let lastTrail = 0;
    let animZoom = false;
    // render() jest wołane w każdej klatce; przeliczamy tylko wtedy, gdy zmienił się czas, stan z App albo widok mapy.
    let lastT = NaN;
    let lastS: RenderState | null = null;
    let viewDirty = true;
    let trailsPending = true;
    map.on("zoomanim", () => {
      animZoom = true;
    });
    map.on("zoomend", () => {
      animZoom = false;
      lastTrail = 0;
    });
    // po przesunięciu widać statki, których dotąd nie aktualizowaliśmy; dodane od nowa markery mają świeży DOM bez obrotu i klas
    map.on("moveend zoomend layeradd", () => {
      viewDirty = true;
    });
    let lastPanel = false;
    // Środek widocznego obszaru między panelami: lewy 16 + 300 px (od 1024 px szerokości), prawy 16 + 400 px,
    // u góry nagłówek (80 px), na dole oś czasu (104 px). Dodatnie przesunięcie = statek w lewo od środka mapy.
    const panelOffset = (): [number, number] => {
      if (!lastPanel || el.clientWidth <= 900) return [0, 12];
      const left = el.clientWidth >= 1024 ? 316 : 0;
      const right = 416;
      return [(right - left) / 2, 12];
    };
    const centerFor = (pos: LL, zoom: number) => {
      const [ox, oy] = panelOffset();
      return map.unproject(map.project(pos, zoom).add([ox, oy]), zoom);
    };
    const waitMoveEnd = (ms: number) =>
      new Promise<void>((resolve) => {
        let done = false;
        const fin = () => {
          if (done) return;
          done = true;
          flying = false;
          resolve();
        };
        map.once("moveend", fin);
        setTimeout(fin, ms + 600);
      });

    let lastFocusKey = "";

    let hovered: string | null = null;
    const api: MapApi = {
      hoverShip: () => {},
      zoom: () => map.getZoom(),
      async flyToPoint(ll, zoom) {
        lastPanel = true;
        map.stop();
        flying = true;
        const p = waitMoveEnd(1600);
        map.flyTo(centerFor(ll, zoom), zoom, { duration: 1.5, easeLinearity: 0.2 });
        await p;
      },
      async flyToShip(id, t, zoom, duration = 1.6) {
        const s = shipById[id];
        if (!s) return;
        lastPanel = true;
        const pos = displayPos(stateAt(s, t));
        map.stop();
        flying = true;
        const p = waitMoveEnd(duration * 1000);
        map.flyTo(centerFor(pos, zoom), zoom, { duration, easeLinearity: 0.2 });
        await p;
      },
      async flyToIncident(inc) {
        const pts: LL[] = inc.track.flatMap((p) => [[p.lat, p.lon], [p.aLat, p.aLon]] as LL[]);
        const b = L.latLngBounds(pts);
        const wide = el.clientWidth > 900;
        map.stop();
        flying = true;
        const p = waitMoveEnd(2000);
        map.flyToBounds(b, {
          paddingTopLeft: [wide ? 440 : 30, 90],
          paddingBottomRight: [wide ? 60 : 30, 150],
          duration: 1.8,
          maxZoom: 12.5,
        });
        await p;
      },
      flyToLines(lines) {
        const pts = lines.flat();
        if (!pts.length) return;
        const wide = el.clientWidth > 900;
        map.stop();
        map.flyToBounds(L.latLngBounds(pts), { paddingTopLeft: [wide ? 500 : 30, 90], paddingBottomRight: [wide ? 60 : 30, 150], duration: 1.2, maxZoom: 10 });
      },
      render(t, s) {
        lastPanel = s.panelOpen;
        // W trakcie animowanego zoomu Leaflet sam skaluje warstwy — nie ruszamy DOM, żeby nie było szarpania i artefaktów.
        if (animZoom) return;
        const changed = viewDirty || t !== lastT || s !== lastS;
        if (changed) trailsPending = true;
        if (!changed && !trailsPending) return;
        const now = performance.now();
        if (!changed && now - lastTrail <= 110) return;
        lastT = t;
        lastS = s;
        viewDirty = false;
        showWindows(s.windowIds);
        showSegment(s.segment, s.segmentPick);
        applyVisible(s.visibleIds);
        if (s.preview !== curPreview) {
          curPreview = s.preview;
          buildPreview(s.preview);
          lastFocusKey = "";
          curHighlight = "";
        }
        const hk = s.preview ? "pv" : (s.highlight ?? []).join("|");
        if (hk !== curHighlight) {
          curHighlight = hk;
          if (!s.preview) highlightAssets(s.highlight?.length ? s.highlight : null);
        }
        if (s.preview) {
          trailsPending = false;
          updatePreview(t);
          focusNorm.setLatLngs([]);
          focusInc.setLatLngs([]);
          focusLink.setLatLngs([]);
          if (focusG.hasLayer(focusLabel)) focusG.removeLayer(focusLabel);
          for (const o of sarObjs) if (o.on) { map.removeLayer(o.g); o.on = false; }
          return;
        }

        let followPos: LL | null = null;
        let selPos: LL | null = null;
        let selShip: Ship | null = null;
        // Statki poza widokiem (z zapasem) nie dostają zmian DOM; po przesunięciu mapy moveend wymusza przeliczenie.
        // Aktualizujemy też te, których marker wciąż stoi w widoku (statek właśnie z niego wypłynął).
        const vb = map.getBounds().pad(0.25);
        for (const e of markers) {
          if (curVisible && !curVisible.has(e.ship.id)) continue;
          const st = stateAt(e.ship, t);
          const off = st.ais === "off";
          const pos = displayPos(st);
          const key = e.ship.id === s.selectedId || e.ship.id === s.followId;
          if (!key && !vb.contains(pos) && !vb.contains(e.m.getLatLng())) continue;
          e.m.setLatLng(pos);
          const el2 = e.m.getElement();
          if (el2) {
            if (e.el !== el2) {
              e.el = el2;
              e.inner = el2.querySelector(".ship-mk");
              e.rot = el2.querySelector(".ship-rot");
            }
            e.rot!.style.transform = `rotate(${st.cog}deg)`;
            e.inner!.classList.toggle("is-off", off);
            e.inner!.classList.toggle("is-sel", e.ship.id === s.selectedId);
            e.inner!.classList.toggle("is-hover", e.ship.id === hovered);
          }
          if (e.ship.id === s.followId) followPos = pos;
          if (e.ship.id === s.selectedId) {
            selPos = pos;
            selShip = e.ship;
          }
        }
        if (followPos && !flying) {
          const target = map.project(centerFor(followPos, map.getZoom()), map.getZoom());
          const cur = map.project(map.getCenter(), map.getZoom());
          if (target.distanceTo(cur) > 1.5) map.panTo(map.unproject(target, map.getZoom()), { animate: false });
        }

        if (now - lastTrail > 110) {
          lastTrail = now;
          trailsPending = false;
          // krótkie ślady statków w widoku (30 min); poza widokiem ślad jest czyszczony raz
          for (const e of markers) {
            if (curVisible && !curVisible.has(e.ship.id)) continue;
            if (!vb.contains(e.m.getLatLng())) {
              if (e.trailOn) {
                e.trail.setLatLngs([]);
                e.trailOn = false;
              }
              continue;
            }
            e.trailOn = true;
            const pts: LL[] = [];
            for (let k = 0; k <= 15; k++) {
              const st = stateAt(e.ship, t - k * 2 * MIN);
              if (st.ais === "off") break;
              pts.push([st.aLat, st.aLon]);
            }
            e.trail.setLatLngs(pts);
          }
          // ślad wybranego statku
          if (selShip && selPos) {
            const from = s.trailFrom ?? t - 2 * H;
            const step = Math.max(30_000, (t - from) / 400);
            const raw: { ll: LL; cat: Cat | null }[] = [];
            for (let tt = from; tt <= t; tt += step) {
              const st = stateAt(selShip, tt);
              const inInc = selShip.incidents.some((i) => tt >= i.start && tt <= i.end);
              raw.push({ ll: displayPos(st), cat: st.ais === "off" ? null : inInc ? "i" : "n" });
            }
            raw.push({ ll: selPos, cat: stateAt(selShip, t).ais === "off" ? null : selShip.incidents.some((i) => t >= i.start && t <= i.end) ? "i" : "n" });
            const segs = splitSegs(raw);
            focusNorm.setLatLngs(segs.n);
            focusInc.setLatLngs(segs.i);
            // najbliższa infrastruktura
            let best = { km: Infinity, at: selPos as LL, a: ASSETS[0] };
            for (const a of ASSETS) {
              if (a.inactive) continue;
              const n = nearestOnParts(selPos, a.parts);
              if (n.km < best.km) best = { km: n.km, at: n.at, a };
            }
            if (best.km < 25) {
              focusLink.setLatLngs([selPos, best.at]);
              // plakietka przy statku, po stronie przeciwnej do kabla: nie zasłania statku, jego okręgu ani linii
              focusLabel.setLatLng(selPos);
              const side = map.latLngToLayerPoint(best.at).x >= map.latLngToLayerPoint(selPos).x ? "left" : "right";
              const txt = `${best.km < 1 ? `${Math.round(best.km * 1000)} m` : `${f1(best.km)} km`} · ${best.a.name}`;
              if (txt + side !== labelText) {
                labelText = txt + side;
                focusLabel.setIcon(
                  L.divIcon({ className: "", html: `<div class="dist-label ${side} ${best.km < 1 ? "near" : ""}">${esc(txt)}</div>`, iconSize: [0, 0] }),
                );
              }
              if (!focusG.hasLayer(focusLabel)) focusG.addLayer(focusLabel);
            } else {
              focusLink.setLatLngs([]);
              if (focusG.hasLayer(focusLabel)) focusG.removeLayer(focusLabel);
            }
            lastFocusKey = selShip.id;
          } else if (lastFocusKey) {
            lastFocusKey = "";
            focusNorm.setLatLngs([]);
            focusInc.setLatLngs([]);
            focusLink.setLatLngs([]);
            if (focusG.hasLayer(focusLabel)) focusG.removeLayer(focusLabel);
          }
        }

        // przeloty Sentinel-1: widoczne ±30 min wokół czasu przelotu
        for (const o of sarObjs) {
          const dt = Math.abs(t - o.p.t);
          const vis = dt < 30 * MIN;
          if (vis && !o.on) {
            o.g.addTo(map);
            o.on = true;
          } else if (!vis && o.on) {
            map.removeLayer(o.g);
            o.on = false;
          }
          if (vis) {
            const a = 1 - dt / (30 * MIN);
            o.poly.setStyle({ opacity: 0.2 + 0.7 * a, fillOpacity: 0.02 + 0.08 * a });
            for (const e of o.echoes) e.setOpacity(0.25 + 0.75 * a);
          }
        }
      },
    };
    api.hoverShip = (id) => {
      if (id === hovered) return;
      const set = (sid: string | null, on: boolean) => {
        const e = sid ? markers.find((m) => m.ship.id === sid) : null;
        e?.m.getElement()?.querySelector(".ship-mk")?.classList.toggle("is-hover", on);
      };
      set(hovered, false);
      hovered = id;
      set(id, true);
    };
    apiRef.current = api;

    map.on("dragstart", () => cb.current.onUserPan());
    map.on("click", (e: L.LeafletMouseEvent) => cb.current.onMapClick([e.latlng.lat, e.latlng.lng]));

    return () => {
      apiRef.current = null;
      // przerwany lot kamery na usuniętej mapie wywołuje redraw canvasu bez kontekstu (StrictMode w dev)
      map.stop();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // podkład
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const ls = makeBasemap(basemap);
    ls.forEach((l) => l.addTo(map));
    map.getContainer().style.background = BASEMAP_BG[basemap];
    // Żaden kafel się nie wczytał, a kilka zwróciło błąd: brak sieci albo brak kafli lokalnych.
    const base = ls[0];
    let loads = 0;
    let errors = 0;
    const onLoad = () => {
      loads++;
    };
    const onError = () => {
      if (++errors === 6 && loads === 0) cb.current.onBasemapFail(basemap);
    };
    if (base instanceof L.GridLayer) base.on("tileload", onLoad).on("tileerror", onError);
    return () => {
      if (base instanceof L.GridLayer) base.off("tileload", onLoad).off("tileerror", onError);
      ls.forEach((l) => map.removeLayer(l));
    };
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    const g = groupsRef.current;
    if (!map || !g) return;
    const set = (layer: L.LayerGroup, on: boolean) => {
      if (on && !map.hasLayer(layer)) layer.addTo(map);
      if (!on && map.hasLayer(layer)) map.removeLayer(layer);
    };
    set(g.traps, layers.traps);
    set(g.sarCat, layers.sar);
    set(g.sarEchoes, layers.sarEchoes);
    set(g.waves, layers.waves);
    set(g.seabed, layers.seabed);
    set(g.cables, layers.cables);
    set(g.pipes, layers.pipes);
    set(g.trails, layers.ships);
    set(g.ships, layers.ships);
    // Pułapki i linie dzielą jeden canvas, w którym kolejność rysowania = kolejność dodania:
    // po włączeniu pułapek albo kabli tła przywracamy linie nad pułapkami, a chronione kable na sam wierzch.
    for (const lg of [g.seabed, g.cables, g.pipes]) {
      if (map.hasLayer(lg)) lg.eachLayer((l) => (l as L.Path).bringToFront());
    }
  }, [layers]);

  return <div ref={elRef} className="absolute inset-0" />;
}
