"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BASEMAPS, FALLBACK_BASEMAP, isBasemapId, type BasemapId } from "@/lib/basemap";
import { groupPasses, orbitLabel, passesInWindows, satShort, windowFrom, windowsAt, windowsForIncident } from "@/lib/data/context";
import { H, f1, fmtDateUTC, fmtUTC } from "@/lib/time";
import { stateAt } from "@/lib/track";
import type { Incident } from "@/lib/types";
import IncidentPanel from "./IncidentPanel";
import MapView, { type Layers, type MapApi, type RenderState } from "./MapView";
import ShipPanel from "./ShipPanel";
import Sidebar from "./Sidebar";
import { useSnapshot } from "./SnapshotContext";
import Timeline, { type TimeMarker } from "./Timeline";

const SPEEDS = [10, 30, 60, 120, 300, 600];
const DEFAULT_SPEED: Record<number, number> = { 1: 60, 3: 120, 5: 300 };
const RANGES = [1, 3, 5];

/**
 * Zegar aplikacji. Nie ma trybu „na żywo”: koniec osi czasu to zawsze chwila snapshotu z danych.
 * pinned = widok stanu w chwili snapshotu; w przeciwnym razie odtwarzanie okna [start, end].
 */
interface Clock {
  t: number;
  start: number;
  end: number;
  pinned: boolean;
  playing: boolean;
  speed: number;
  hold: boolean;
  rangeH: number;
}
interface PClock {
  t: number;
  start: number;
  end: number;
  playing: boolean;
  speed: number;
}

export default function App() {
  const snap = useSnapshot();
  const SNAP_T = snap.t;
  const { shipById } = snap;
  const mapApi = useRef<MapApi | null>(null);
  const [layers, setLayers] = useState<Layers>({ ships: true, cables: true, pipes: true, seabed: true, traps: true, sar: true, waves: false });
  const [basemap, setBasemapState] = useState<BasemapId>(() => {
    try {
      const v = localStorage.getItem("vector.basemap");
      if (isBasemapId(v)) return v;
    } catch {}
    return "bathy";
  });
  const setBasemap = (b: BasemapId) => {
    setBasemapState(b);
    try {
      localStorage.setItem("vector.basemap", b);
    } catch {}
  };
  const [pinned, setPinned] = useState(true);
  const [rangeH, setRangeH] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(60);
  const [ui, setUi] = useState(() => ({ t: SNAP_T, start: SNAP_T - H, end: SNAP_T, pt: 0 }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [closeUp, setCloseUp] = useState(false);
  const [preview, setPreview] = useState<Incident | null>(null);
  const [pPlaying, setPPlaying] = useState(false);
  const [pSpeed, setPSpeed] = useState(1);
  const pBase = useRef(1);
  const [toast, setToast] = useState<{ text: string; color: string } | null>(null);

  const clock = useRef<Clock>({
    t: SNAP_T, start: SNAP_T - H, end: SNAP_T, pinned: true, playing: false, speed: 60, hold: false, rangeH: 1,
  });
  const pclock = useRef<PClock | null>(null);
  const rs = useRef<RenderState>({ selectedId: null, followId: null, preview: null, trailFrom: null, panelOpen: false, windowIds: [] });

  // okna z config/windows.json: podgląd incydentu → okna incydentu, inaczej → okna obejmujące chwilę z osi czasu
  const allWindows = useMemo(() => snap.sarCatalog?.windows ?? snap.seaState?.windows.map(windowFrom) ?? [], [snap]);
  const hourBucket = Math.floor(ui.t / H);
  const windowIds = useMemo(
    () => (preview ? windowsForIncident(allWindows, preview) : windowsAt(allWindows, hourBucket * H)).map((w) => w.id),
    [allWindows, preview, hourBucket],
  );

  useEffect(() => {
    rs.current = {
      selectedId,
      followId,
      preview,
      trailFrom: pinned ? null : clock.current.start,
      panelOpen: !!selectedId,
      windowIds,
    };
  }, [selectedId, followId, preview, pinned, ui.start, windowIds]);

  // ── pętla symulacji ───────────────────────────────────────────
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    const loop = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const c = clock.current;
      const pc = pclock.current;
      if (pc) {
        if (pc.playing) {
          pc.t += dt * pc.speed;
          if (pc.t >= pc.end) {
            pc.t = pc.end;
            pc.playing = false;
            setPPlaying(false);
          }
        }
      } else if (c.pinned) {
        c.t = SNAP_T;
        c.end = SNAP_T;
        c.start = SNAP_T - c.rangeH * H;
      } else if (c.playing && !c.hold) {
        c.t += dt * c.speed;
        if (c.t >= c.end) {
          c.t = c.end;
          c.playing = false;
          setPlaying(false);
        }
      }
      mapApi.current?.render(pc ? pc.t : c.t, rs.current);
      if (now - lastUi > 100) {
        lastUi = now;
        setUi({ t: c.t, start: c.start, end: c.end, pt: pc?.t ?? 0 });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toastTimer = useRef<number | undefined>(undefined);
  const flash = useCallback((text: string, color = "#22d3ee") => {
    setToast({ text, color });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  // ── sterowanie czasem ─────────────────────────────────────────
  const goSnapshot = () => {
    const c = clock.current;
    c.pinned = true;
    c.playing = false;
    c.hold = false;
    setPinned(true);
    setPlaying(false);
    setCloseUp(false);
    setFollowId(null);
  };

  const startReplay = (h: number, autoplay = true) => {
    const n = SNAP_T;
    const c = clock.current;
    c.pinned = false;
    c.rangeH = h;
    c.start = n - h * H;
    c.end = n;
    c.t = c.start;
    c.playing = autoplay;
    c.hold = false;
    c.speed = DEFAULT_SPEED[h];
    setPinned(false);
    setRangeH(h);
    setPlaying(autoplay);
    setSpeed(c.speed);
    setUi((u) => ({ ...u, start: c.start, end: c.end, t: c.t }));
  };

  const togglePlay = () => {
    const c = clock.current;
    if (c.pinned) {
      // ze stanu snapshotu: odtwórz okno od początku
      startReplay(c.rangeH);
      return;
    }
    if (!c.playing && c.t >= c.end - 1000) c.t = c.start;
    c.playing = !c.playing;
    setPlaying(c.playing);
  };

  const seek = (t: number) => {
    const c = clock.current;
    if (c.pinned) {
      c.pinned = false;
      c.start = SNAP_T - c.rangeH * H;
      c.end = SNAP_T;
      c.playing = false;
      setPinned(false);
      setPlaying(false);
    }
    c.t = Math.max(c.start, Math.min(c.end, t));
  };

  // ── statki ────────────────────────────────────────────────────
  const selectShip = (id: string) => {
    if (preview) closePreview(false);
    setSelectedId(id);
    if (followId && followId !== id) {
      setFollowId(null);
      setCloseUp(false);
    }
    const z = mapApi.current?.zoom() ?? 7;
    mapApi.current?.flyToShip(id, clock.current.t, Math.max(z, 9.75), 1.5);
  };

  const closeShip = () => {
    setSelectedId(null);
    setFollowId(null);
    setCloseUp(false);
  };

  const closeUpReplay = async (h: number = rangeH) => {
    const id = selectedId;
    if (!id) return;
    startReplay(h, false);
    const c = clock.current;
    c.hold = true;
    c.speed = 60;
    setSpeed(60);
    setCloseUp(true);
    setFollowId(id);
    await mapApi.current?.flyToShip(id, c.start, 12, 2.4);
    c.hold = false;
    c.playing = true;
    setPlaying(true);
  };

  const toggleFollow = async () => {
    if (followId) {
      setFollowId(null);
      return;
    }
    if (!selectedId) return;
    const z = mapApi.current?.zoom() ?? 10;
    await mapApi.current?.flyToShip(selectedId, clock.current.t, Math.max(z, 11), 1.2);
    setFollowId(selectedId);
  };

  // ── podgląd incydentu ─────────────────────────────────────────
  const openPreview = async (inc: Incident) => {
    clock.current.hold = true;
    const start = inc.track[0].t;
    const end = inc.track[inc.track.length - 1].t;
    const base = (end - start) / 40_000;
    pBase.current = base;
    const pc: PClock = { t: start, start, end, playing: false, speed: base };
    pclock.current = pc;
    setPSpeed(base);
    setPPlaying(false);
    setPreview(inc);
    setFollowId(null);
    await mapApi.current?.flyToIncident(inc);
    if (pclock.current === pc) {
      pc.playing = true;
      setPPlaying(true);
    }
  };

  function closePreview(flyBack = true) {
    pclock.current = null;
    setPreview(null);
    clock.current.hold = false;
    if (closeUp && selectedId) setFollowId(selectedId);
    if (flyBack && selectedId) mapApi.current?.flyToShip(selectedId, clock.current.t, 10, 1.6);
  }

  const pToggle = () => {
    const pc = pclock.current;
    if (!pc) return;
    if (!pc.playing && pc.t >= pc.end - 1000) pc.t = pc.start;
    pc.playing = !pc.playing;
    setPPlaying(pc.playing);
  };
  const pSeek = (t: number) => {
    const pc = pclock.current;
    if (pc) pc.t = Math.max(pc.start, Math.min(pc.end, t));
  };

  // ── decyzje operatora ─────────────────────────────────────────
  const decide = (d: "DISPATCH" | "DEFER" | "FALSE_ALARM") => {
    const s = selectedId ? shipById[selectedId] : null;
    if (!s) return;
    if (d === "DISPATCH") {
      const st = stateAt(s, clock.current.t);
      const pos = st.ais === "on" ? [st.aLon, st.aLat] : [st.kLon, st.kLat];
      const gj = {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: pos.map((v) => Math.round(v * 1e5) / 1e5) },
            properties: {
              name: s.name, mmsi: s.mmsi, imo: s.imo, sog_kn: Math.round(st.sog * 10) / 10, cog_deg: Math.round(st.cog),
              ais: st.ais, observed_utc: new Date(st.ais === "on" ? clock.current.t : st.kT).toISOString(),
              cable_risk_score: Math.round(s.risk.score * 100) / 100, evidence: s.evidence,
              incidents: s.incidents.map((i) => i.id),
              snapshot_utc: new Date(SNAP_T).toISOString(), scoring_config: snap.config.version,
              data_commit: snap.manifest?.git.commit ?? null,
              ...(snap.synthetic ? { note: "SAMPLE DATA" } : {}),
            },
          },
        ],
      };
      const blob = new Blob([JSON.stringify(gj, null, 2)], { type: "application/geo+json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `dispatch_${s.name.replace(/\s+/g, "_")}_${fmtUTC(clock.current.t, false).replace(":", "")}Z.geojson`;
      a.click();
      URL.revokeObjectURL(a.href);
      flash(`DISPATCH · ${s.name}: coordinates exported (GeoJSON)`, "#ef4444");
    } else if (d === "DEFER") {
      flash(`DEFER · ${s.name}: added to monitoring`, "#f59e0b");
    } else {
      flash(`FALSE ALARM · saved as a local normal-traffic zone`, "#94a3b8");
    }
  };

  // ── klawiatura ────────────────────────────────────────────────
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.code === "Space") {
      e.preventDefault();
      if (preview) pToggle();
      else togglePlay();
    } else if (e.key === "Escape") {
      if (preview) closePreview();
      else if (selectedId) closeShip();
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ── markery osi czasu ─────────────────────────────────────────
  const mainMarkers: TimeMarker[] = [
    ...snap.incidents.filter((i) => i.end >= ui.start && i.start <= ui.end).map((i) => ({
      t: Math.max(i.start, ui.start),
      t2: Math.min(i.end, ui.end),
      kind: `incident-${i.severity}` as TimeMarker["kind"],
      label: `${shipById[i.shipId].name}: ${i.title}`,
    })),
    // prawdziwe przeloty z katalogu; przykładowe z mocka tylko, gdy katalogu brak
    ...(snap.sarCatalog
      ? groupPasses(passesInWindows(snap.sarCatalog, windowIds)).map((g) => ({ t: g.t, label: `${satShort(g.sat)} pass · ${orbitLabel(g.orbit)}` }))
      : snap.sarPasses.map((p) => ({ t: p.t, label: `${p.sat} pass${p.synthetic ? " (sample)" : ""}` }))
    )
      .filter((p) => p.t >= ui.start && p.t <= ui.end)
      .map((p) => ({ ...p, kind: "sar" as const })),
  ];
  const pvMarkers: TimeMarker[] = preview
    ? [
        { t: preview.start, t2: preview.end, kind: `incident-${preview.severity}` as TimeMarker["kind"], label: "Incident window" },
        ...preview.events.filter((e) => e.kind !== "sar").map((e) => ({ t: e.t, kind: "event" as const, label: e.text })),
        ...preview.sar.map((s) => ({ t: s.t, kind: "sar" as const, label: `${s.sat} detection${snap.synthetic ? " (synthetic)" : ""}` })),
        ...(snap.sarCatalog ? groupPasses(passesInWindows(snap.sarCatalog, windowIds)) : [])
          .filter((g) => g.t >= preview.track[0].t && g.t <= preview.track[preview.track.length - 1].t)
          .map((g) => ({ t: g.t, kind: "sar" as const, label: `${satShort(g.sat)} pass · ${orbitLabel(g.orbit)}` })),
      ]
    : [];

  const selected = selectedId ? shipById[selectedId] : null;
  const followShip = closeUp && selected ? selected : null;
  const fst = followShip ? stateAt(followShip, ui.t) : null;

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#070b11]">
      <MapView
        snapshot={snap}
        layers={layers}
        basemap={basemap}
        apiRef={mapApi}
        onShipClick={selectShip}
        onMapClick={() => {}}
        onUserPan={() => {
          if (followId) setFollowId(null);
        }}
        onBasemapFail={(id) => {
          if (id === FALLBACK_BASEMAP) return;
          // bez zapisu do localStorage: przy następnym uruchomieniu znów próbujemy wybranego podkładu
          setBasemapState(FALLBACK_BASEMAP);
          const label = BASEMAPS.find((b) => b.id === id)?.label ?? id;
          flash(`Basemap “${label}” is not loading (no network?). Switched to “Vector” (offline).`, "#f59e0b");
        }}
      />

      <div className="pointer-events-none absolute inset-0 z-[1000]">
        {/* lewa kolumna */}
        <div className={`absolute bottom-[104px] left-4 top-4 w-[300px] ${selected ? "max-lg:hidden" : ""} ${preview ? "hidden" : ""}`}>
          <Sidebar layers={layers} onLayers={setLayers} basemap={basemap} onBasemap={setBasemap} selectedId={selectedId} onSelect={selectShip} />
        </div>

        {preview && (
          <div className="absolute bottom-[104px] left-4 top-4 w-[min(400px,calc(100vw-2rem))]">
            <IncidentPanel inc={preview} t={ui.pt} onClose={() => closePreview()} onSeek={pSeek} />
          </div>
        )}

        {/* prawa kolumna */}
        {selected && !preview && (
          <div className="absolute bottom-[104px] right-4 top-4 w-[min(400px,calc(100vw-2rem))]">
            <ShipPanel
              ship={selected}
              t={ui.t}
              rangeH={rangeH}
              following={followId === selected.id}
              closeUpActive={closeUp}
              onClose={closeShip}
              onPreview={openPreview}
              onCloseUp={() => closeUpReplay()}
              onFollow={toggleFollow}
              onDecision={decide}
            />
          </div>
        )}

        {/* snapshot: zawsze widoczny (zarys, sekcja 2: nigdy „live”) */}
        <div className="absolute left-1/2 top-4 -translate-x-1/2 max-[1100px]:hidden">
          <div
            title={[
              `Track window from ${fmtUTC(snap.windowStart, false)} UTC`,
              snap.manifest?.git.commit ? `data from commit ${snap.manifest.git.commit.slice(0, 10)}${snap.manifest.git.dirty ? " (with uncommitted changes)" : ""}` : "no commit information",
              ...snap.warnings,
            ].join("\n")}
            className="pointer-events-auto flex items-center gap-2 whitespace-nowrap rounded-full border border-white/10 bg-[#0a1018]/90 px-3.5 py-1.5 text-[11.5px] shadow-xl backdrop-blur-md"
          >
            <span className="font-semibold uppercase tracking-[0.14em] text-slate-400">Snapshot ·</span>
            <span className="font-mono tabular-nums text-white">
              {snap.manifestT == null ? "— (manifest.json missing)" : `${fmtDateUTC(snap.manifestT)} ${fmtUTC(snap.manifestT, false)} UTC`}
            </span>
            {snap.manifestSynthetic && (
              <span className="rounded bg-amber-300/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-amber-200">SYNTHETIC VESSELS</span>
            )}
            {snap.warnings.length > 0 && <span className="text-amber-300" aria-label="warnings">⚠</span>}
          </div>
        </div>

        {/* HUD replay z bliska */}
        {followShip && fst && !preview && (
          <div className="absolute left-1/2 top-[60px] -translate-x-1/2 max-[1100px]:hidden">
            <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-cyan-300/25 bg-[#0a1018]/90 py-1.5 pl-4 pr-1.5 shadow-xl backdrop-blur-md">
              <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-300" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-cyan-200">Close-up replay</span>
              <span className="text-[13px] font-medium text-white">{followShip.name}</span>
              <span className="font-mono text-[12px] tabular-nums text-slate-400">
                {fst.ais === "off" ? <span className="text-red-300">AIS OFF</span> : `${f1(fst.sog)} kn · ${Math.round(fst.cog)}°`}
              </span>
              {!followId && (
                <button onClick={toggleFollow} className="rounded-full bg-white/10 px-3 py-1 text-[12px] text-white hover:bg-white/20">
                  Follow again
                </button>
              )}
              <button onClick={goSnapshot} className="rounded-full bg-white/5 px-3 py-1 text-[12px] text-slate-300 hover:bg-white/15">
                End
              </button>
            </div>
          </div>
        )}

        {/* pasek czasu */}
        <div className="absolute inset-x-4 bottom-4">
          {preview ? (
            <Timeline
              pinned={false}
              snapshotLabel={`${fmtDateUTC(SNAP_T).slice(0, 5)} ${fmtUTC(SNAP_T, false)} UTC${snap.synthetic ? " · synthetic vessels" : ""}`}
              playing={pPlaying}
              speed={pSpeed}
              speeds={[0.5, 1, 2, 4].map((k) => pBase.current * k)}
              t={ui.pt}
              start={preview.track[0].t}
              end={preview.track[preview.track.length - 1].t}
              markers={pvMarkers}
              accent="red"
              hideBehind
              onPlay={pToggle}
              onSeek={pSeek}
              onSpeed={(s) => {
                if (pclock.current) pclock.current.speed = s;
                setPSpeed(s);
              }}
              left={
                <div className="flex flex-col">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-red-300">Preview</span>
                  <button onClick={() => closePreview()} className="mt-0.5 rounded-lg border border-white/10 px-2.5 py-1 text-[12px] text-slate-200 hover:bg-white/10">
                    ← Back
                  </button>
                </div>
              }
            />
          ) : (
            <Timeline
              pinned={pinned}
              snapshotLabel={`${fmtDateUTC(SNAP_T).slice(0, 5)} ${fmtUTC(SNAP_T, false)} UTC${snap.synthetic ? " · synthetic vessels" : ""}`}
              playing={playing}
              speed={speed}
              speeds={SPEEDS}
              t={ui.t}
              start={ui.start}
              end={ui.end}
              markers={mainMarkers}
              onPlay={togglePlay}
              onSeek={seek}
              onSpeed={(s) => {
                clock.current.speed = s;
                setSpeed(s);
              }}
              left={
                <>
                  <button
                    onClick={goSnapshot}
                    title="State at the snapshot time"
                    className={`flex h-10 items-center gap-2 rounded-xl border px-3 text-[12px] font-semibold tracking-wider transition ${
                      pinned ? "border-cyan-300/40 bg-cyan-400/15 text-cyan-100" : "border-white/10 text-slate-400 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-sm ${pinned ? "bg-cyan-300" : "bg-slate-500"}`} />
                    SNAPSHOT
                  </button>
                  <div className="flex flex-col">
                    <span className="text-[10px] uppercase tracking-wider text-slate-500">Replay — before snapshot</span>
                    <div className="mt-0.5 flex rounded-lg border border-white/10 p-0.5">
                      {RANGES.map((h) => (
                        <button
                          key={h}
                          onClick={() => (closeUp ? closeUpReplay(h) : startReplay(h))}
                          className={`rounded-md px-2.5 py-0.5 text-[12px] font-medium transition ${
                            !pinned && rangeH === h ? "bg-cyan-400/20 text-cyan-100" : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {h} h
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              }
            />
          )}
        </div>

        {toast && (
          <div className="absolute left-1/2 top-16 -translate-x-1/2">
            <div
              className="rounded-xl border bg-[#0a1018]/95 px-4 py-2.5 text-[13px] text-slate-100 shadow-2xl backdrop-blur"
              style={{ borderColor: toast.color + "66" }}
            >
              {toast.text}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
