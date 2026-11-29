"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BASEMAPS, FALLBACK_BASEMAP, isBasemapId, type BasemapId } from "@/lib/basemap";
import { groupPasses, orbitLabel, passesInWindows, satShort, windowFrom, windowsAt, windowsForIncident } from "@/lib/data/context";
import { H, f1, fmtDateUTC, fmtUTC } from "@/lib/time";
import { stateAt } from "@/lib/track";
import type { Incident } from "@/lib/types";
import { kmAlong, segmentLines, type Segment } from "@/lib/forensics/crossings";
import {
  DEMO_PRESET_ID, DEMO_VESSEL_ID, REPLAY_SPEEDS, defaultReplaySpeed, failureName, replayIncident, rowKey, sarPassesOver, windowPresets,
} from "@/lib/forensics/helpers";
import { firstAlertEpisode, rankCrossings, type ForensicsRow } from "@/lib/forensics/rank";
import { buildReport, reportFilename, reportHtml } from "@/lib/forensics/report";
import { parseMission, serializeMission, type Mission } from "@/lib/mission";
import { RESPONSE } from "@/lib/response/units";
import type { LL } from "@/lib/geo";
import ForensicsPanel from "./ForensicsPanel";
import Header from "./Header";
import IncidentPanel from "./IncidentPanel";
import MapView, { type Layers, type MapApi, type RenderState } from "./MapView";
import ShipPanel from "./ShipPanel";
import { DarkCardPanel } from "./SarEvidence";
import Sidebar, { relatesToAsset } from "./Sidebar";
import SourcesModal from "./SourcesModal";
import { useSnapshot, useWorkspace } from "./SnapshotContext";
import { isClientWorkspace } from "@/lib/workspace";
import Timeline, { type TimeMarker } from "./Timeline";

const SPEEDS = [10, 30, 60, 120, 300, 600];
const DEFAULT_SPEED: Record<number, number> = { 1: 60, 3: 120, 5: 300 };
const RANGES = [1, 3, 5];
const MIN_MS = 60_000;

function download(name: string, body: string, type: string) {
  const blob = new Blob([body], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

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
  const [layers, setLayers] = useState<Layers>({ ships: true, cables: true, pipes: true, seabed: true, traps: true, sar: true, sarEchoes: true, waves: false });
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
  const [previewKind, setPreviewKind] = useState<"incident" | "forensics">("incident");
  const [sources, setSources] = useState(false);

  // ── konfigurator misji: stan w URL (link do udostępnienia) ─────
  const { ws } = useWorkspace();
  const clientWs = isClientWorkspace(ws);
  const assetIds = useMemo(() => snap.assets.map((a) => a.id), [snap]);
  // przestrzeń klienta bez kabla domyślnego: start na pierwszym obiekcie klienta z geometrią
  const [mission, setMissionState] = useState<Mission>(() =>
    parseMission(window.location.search, assetIds, snap.assets.find((a) => a.parts.length)?.id),
  );
  const setMission = useCallback((m: Mission) => setMissionState(m), []);
  useEffect(() => {
    const q = serializeMission(mission);
    if (q !== window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${q}${window.location.hash}`);
  }, [mission]);
  const forensics = mission.mode === "forensics";
  const mAsset = mission.asset === "all" ? null : snap.assetById[mission.asset] ?? null;

  // ── tryb śledczy: przecięcia odcinka w oknie (geometria w przeglądarce, wynik z pipeline'u) ──
  const bufferKm = (snap.config.episode?.buffer_m ?? 2000) / 1000;
  const maxGapMs = (snap.config.episode?.max_gap_s ?? 1800) * 1000;
  const fFrom = mission.from ?? snap.windowStart;
  const fTo = mission.to ?? snap.t;
  const seg: Segment = mission.seg ?? { part: null, fromKm: 0, toKm: 0 };
  const segKey = `${seg.part}:${seg.fromKm}:${seg.toKm}`;
  const fLines = useMemo(() => (forensics && mAsset ? segmentLines(mAsset.parts, seg) : null), [forensics, mAsset, segKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo<ForensicsRow[]>(
    () => (forensics && mAsset ? rankCrossings([...snap.ships, ...snap.benchmarks], mAsset, seg, { bufferKm, from: fFrom, to: fTo, maxGapMs }) : []),
    [forensics, mAsset, segKey, fFrom, fTo, snap, bufferKm, maxGapMs], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [selKey, setSelKey] = useState<string | null>(null);
  const selRow = rows.find((r) => rowKey(r) === selKey) ?? null;
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<{ part: number; km: number; ll: LL } | null>(null);

  const clock = useRef<Clock>({
    t: SNAP_T, start: SNAP_T - H, end: SNAP_T, pinned: true, playing: false, speed: 60, hold: false, rangeH: 1,
  });
  const pclock = useRef<PClock | null>(null);
  const rs = useRef<RenderState>({
    selectedId: null, followId: null, preview: null, trailFrom: null, panelOpen: false, windowIds: [],
    visibleIds: null, highlight: null, segment: null, segmentPick: null,
  });

  // okna z config/windows.json: podgląd incydentu → okna incydentu, inaczej → okna obejmujące chwilę z osi czasu
  const allWindows = useMemo(() => snap.sarCatalog?.windows ?? snap.seaState?.windows.map(windowFrom) ?? [], [snap]);
  const hourBucket = Math.floor(ui.t / H);
  const windowIds = useMemo(
    () => (preview ? windowsForIncident(allWindows, preview) : windowsAt(allWindows, hourBucket * H)).map((w) => w.id),
    [allWindows, preview, hourBucket],
  );

  // statki na mapie: Triage + obiekt → statki z epizodem/incydentem na obiekcie; Forensics → statki z wyników
  const visibleIds = useMemo(() => {
    if (forensics) return mAsset ? new Set(rows.map((r) => r.vessel.id)) : new Set<string>();
    return mAsset ? new Set(snap.ships.filter((s) => relatesToAsset(s, mAsset)).map((s) => s.id)) : null;
  }, [forensics, mAsset, rows, snap]);

  useEffect(() => {
    rs.current = {
      selectedId,
      followId,
      preview,
      trailFrom: pinned ? null : clock.current.start,
      panelOpen: !!selectedId,
      windowIds,
      visibleIds,
      highlight: mAsset ? [mAsset.id] : null,
      segment: forensics && fLines && seg.part != null ? fLines : null,
      segmentPick: picking && pick ? pick.ll : null,
    };
  }, [selectedId, followId, preview, pinned, ui.start, windowIds, visibleIds, mAsset, forensics, fLines, seg.part, picking, pick]);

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
    setDarkId(null);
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

  // ── echa Sentinel-1 bez AIS (karty dark vessel) ──────────────
  const [darkId, setDarkId] = useState<string | null>(null);
  const darkCard = darkId ? snap.sar?.darkCards.find((c) => c.id === darkId) ?? null : null;
  const selectDark = (id: string) => {
    const c = snap.sar?.darkCards.find((d) => d.id === id);
    if (!c) return;
    if (preview) closePreview(false);
    closeShip();
    setDarkId(id);
    if (!layers.sarEchoes) setLayers({ ...layers, sarEchoes: true });
    mapApi.current?.flyToPoint([c.lat, c.lon], 12);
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
    setPreviewKind("incident");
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

  // ── replay w trybie śledczym (ten sam podgląd na mapie, prędkości 1×/10×/60×/600×) ──
  const openForensics = async (row: ForensicsRow) => {
    if (!mAsset) return;
    const flag = firstAlertEpisode(row.vessel, snap.config.thresholds.alert, fFrom, fTo);
    const inc = replayIncident(snap, row, mAsset, fFrom, fTo, flag);
    const start = inc.track[0].t;
    const end = inc.track[inc.track.length - 1].t;
    const sp = defaultReplaySpeed(end - start);
    clock.current.hold = true;
    const pc: PClock = { t: start, start, end, playing: false, speed: sp };
    pclock.current = pc;
    setPreviewKind("forensics");
    setPSpeed(sp);
    setPPlaying(false);
    setPreview(inc);
    setSelectedId(null);
    setFollowId(null);
    setSelKey(rowKey(row));
    await mapApi.current?.flyToIncident(inc);
    if (pclock.current === pc) {
      pc.playing = true;
      setPPlaying(true);
    }
  };

  const autoKeyOf = (vessel: string, entry: number | null) => `${vessel}@${entry ?? ""}@${fFrom}@${fTo}@${mission.asset}@${segKey}`;
  const selectRow = (row: ForensicsRow) => {
    // wiersz kliknięty ręcznie: efekt auto-replay z URL nie może go otworzyć drugi raz
    manualKey.current = autoKeyOf(row.vessel.id, row.crossing.entry);
    setMission({ ...mission, vessel: row.vessel.id, entry: row.crossing.entry });
    void openForensics(row);
  };

  const applyPreset = (id: string) => {
    const pr = windowPresets(snap).find((x) => x.id === id);
    if (!pr || !pr.assetId) {
      flash(`Preset ${id}: benchmark data not loaded`, "#f59e0b");
      return;
    }
    if (preview) closePreview(false);
    autoKey.current = "";
    manualKey.current = "";
    setPicking(false);
    setPick(null);
    setMission({
      ...mission, mode: "forensics", asset: pr.assetId, seg: null, from: pr.from, to: pr.to, preset: pr.id,
      vessel: id === DEMO_PRESET_ID ? DEMO_VESSEL_ID : pr.vesselId, entry: null,
    });
  };

  // wiersz z URL (albo z presetu) otwiera replay sam, raz na wybór
  const autoKey = useRef("");
  const manualKey = useRef("");
  useEffect(() => {
    if (!forensics || !mission.vessel || !rows.length) return;
    const k = autoKeyOf(mission.vessel, mission.entry);
    if (autoKey.current === k || manualKey.current === k) return;
    const row = rows.find((r) => r.vessel.id === mission.vessel && (mission.entry == null || Math.abs(r.crossing.entry - mission.entry) < MIN_MS)) ??
      rows.find((r) => r.vessel.id === mission.vessel);
    autoKey.current = k;
    if (row && preview?.id !== `forensics-${row.vessel.id}-${row.crossing.entry}`) void openForensics(row);
    // StrictMode (dev) montuje mapę dwa razy: lot kamery na usuniętej mapie nie może „zużyć” klucza
    return () => {
      autoKey.current = "";
    };
  }, [forensics, mission.vessel, mission.entry, rows, fFrom, fTo, mission.asset, segKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // wejście w tryb śledczy / zmiana obiektu: kadr na odcinek
  const lastFly = useRef("");
  useEffect(() => {
    if (!forensics || !fLines?.length || mission.vessel) return;
    const k = `${mission.asset}|${segKey}`;
    if (lastFly.current === k) return;
    lastFly.current = k;
    mapApi.current?.flyToLines(fLines);
    return () => {
      lastFly.current = "";
    };
  }, [forensics, fLines, mission.asset, segKey, mission.vessel]);

  // Triage: start i zmiana chronionego obiektu → kadr na jego trasę (perspektywa operatora jednego kabla)
  const lastTriageFly = useRef("");
  useEffect(() => {
    if (forensics || !mAsset || preview || selectedId) return;
    if (lastTriageFly.current === mAsset.id) return;
    lastTriageFly.current = mAsset.id;
    mapApi.current?.flyToLines(mAsset.parts);
  }, [forensics, mAsset, preview, selectedId]);
  useEffect(() => {
    if (forensics || !mAsset) lastTriageFly.current = "";
  }, [forensics, mAsset]);

  const onAsset = (id: string) => setMission({ ...mission, asset: id, seg: null, vessel: null, entry: null, preset: null });

  // wyjście z trybu śledczego zamyka jego replay
  useEffect(() => {
    if (!forensics && preview && previewKind === "forensics") closePreview(false);
    if (!forensics) {
      setPicking(false);
      setPick(null);
    }
  }, [forensics]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportEvidence = (kind: "json" | "html") => {
    if (!mAsset) return;
    const rep = buildReport({
      snap, asset: mAsset, segment: seg, from: fFrom, to: fTo, bufferKm, rows,
      presetLabel: mission.preset ? windowPresets(snap).find((x) => x.id === mission.preset)?.label ?? mission.preset : null,
    });
    // eksport z przestrzeni klienta: przypadek udostępnienia incydentu służbom
    const out = clientWs ? { ...rep, shared_with: "authority" } : rep;
    if (kind === "json") download(reportFilename(rep, "json"), JSON.stringify(out, null, 2), "application/json");
    else download(reportFilename(rep, "html"), reportHtml(out), "text/html");
    flash(`Evidence exported: ${reportFilename(rep, kind)}`, "#fb923c");
  };

  // ── kliknięcia w mapę: wybór kabla i odcinka (dwa kliknięcia) ──
  const pickAt = (ll: LL, assetId?: string) => {
    const a = mAsset;
    if (!a) return;
    if (assetId && assetId !== a.id) return;
    // rzut na część trasy: przy drugim kliknięciu ta sama część co przy pierwszym
    const parts = pick ? [pick.part] : a.parts.map((_, i) => i);
    let best = { part: -1, km: 0, off: Infinity };
    for (const i of parts) {
      if (a.parts[i].length < 2) continue;
      const k = kmAlong(a.parts[i], ll);
      if (k.offKm < best.off) best = { part: i, km: k.km, off: k.offKm };
    }
    if (best.part < 0 || best.off > 10) {
      flash(`Click on ${a.name} (within 10 km of the route)`, "#f59e0b");
      return;
    }
    if (!pick) {
      setPick({ part: best.part, km: best.km, ll });
      return;
    }
    const s2 = { part: best.part, fromKm: Math.min(pick.km, best.km), toKm: Math.max(pick.km, best.km) };
    setPick(null);
    setPicking(false);
    if (s2.toKm - s2.fromKm < 0.5) s2.toKm = s2.fromKm + 0.5;
    setMission({ ...mission, seg: s2, vessel: null, entry: null, preset: null });
  };

  const onAssetClick = (id: string, ll: LL) => {
    if (!forensics) return;
    if (picking && mAsset) return pickAt(ll, id);
    if (id !== mission.asset) {
      setPick(null);
      setMission({ ...mission, asset: id, seg: null, vessel: null, entry: null, preset: null });
    }
  };

  function closePreview(flyBack = true) {
    if (previewKind === "forensics") setMission({ ...mission, vessel: null, entry: null });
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
              responder_role: RESPONSE.roles[mission.role].label,
              recommended_action: RESPONSE.roles[mission.role].dispatch_label,
              action_note: RESPONSE.roles[mission.role].dispatch_note,
              responder_navigation: "Galileo OSNMA-authenticated GNSS required for responding units (pilot-ready, not part of the demo)",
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
      flash(`DISPATCH · ${RESPONSE.roles[mission.role].dispatch_label} · ${s.name}: coordinates exported (GeoJSON)`, "#ef4444");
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
      if (sources) setSources(false);
      else if (picking) {
        setPicking(false);
        setPick(null);
      } else if (preview) closePreview();
      else if (selectedId) closeShip();
      else if (darkId) setDarkId(null);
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

  const th = snap.config.thresholds;
  const fFlag = previewKind === "forensics" && selRow ? firstAlertEpisode(selRow.vessel, th.alert, fFrom, fTo) : null;
  const fvMarkers: TimeMarker[] =
    preview && previewKind === "forensics" && selRow && mAsset
      ? [
          { t: selRow.crossing.entry, t2: Math.max(selRow.crossing.exit, selRow.crossing.entry + MIN_MS), kind: `incident-${preview.severity}` as TimeMarker["kind"], label: `In the ${mAsset.name} segment buffer` },
          ...snap.failures
            .filter((f) => f.t >= fFrom && f.t <= fTo && (f.windowId === selRow.vessel.benchmark?.windowId || f.assetId === mAsset.id || (f.lineId != null && mAsset.lineIds.includes(f.lineId))))
            .map((f) => ({ t: f.t, kind: "failure" as const, label: `Sourced failure time: ${failureName(snap, f)} ${fmtUTC(f.t, false)} UTC (${f.source})`, caption: `${failureName(snap, f)} failure` })),
          ...(fFlag
            ? [{ t: fFlag.start, kind: "flag" as const, label: `V.E.C.T.O.R. would have flagged here: first episode scoring ≥ ${th.alert} (${fFlag.score.toFixed(2)}). Score covers the whole episode.`, caption: "V.E.C.T.O.R. would have flagged here" }]
            : []),
          ...(sarPassesOver(snap, fLines ?? [], fFrom, fTo) ?? []).map((g) => ({ t: g.t, kind: "sar" as const, label: `${satShort(g.sat)} pass over segment · ${orbitLabel(g.orbit)}` })),
        ]
      : [];
  const pst = preview && previewKind === "forensics" ? stateAt(shipById[preview.shipId], ui.pt) : null;

  const selected = selectedId ? shipById[selectedId] : null;
  const followShip = closeUp && selected ? selected : null;
  const fst = followShip ? stateAt(followShip, ui.t) : null;

  const snapLabel = `${fmtDateUTC(SNAP_T).slice(0, 5)} ${fmtUTC(SNAP_T, false)} UTC${snap.synthetic ? " · synthetic vessels" : ""}`;
  const fReplay = !!preview && previewKind === "forensics";
  const colTop = clientWs ? "top-[112px]" : "top-[80px]";

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#070b11]">
      <MapView
        snapshot={snap}
        layers={layers}
        basemap={basemap}
        apiRef={mapApi}
        onShipClick={selectShip}
        onDarkClick={selectDark}
        onMapClick={(ll) => {
          if (forensics && picking) pickAt(ll);
        }}
        onAssetClick={onAssetClick}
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
        {/* nagłówek: snapshot, config, odznaki, konfigurator misji (zarys, sekcja 2: nigdy „live”) */}
        <div className="absolute inset-x-4 top-4 z-20">
          <Header mission={mission} onMission={setMission} reconstructed={fReplay && !!preview?.trackReconstructed} onSources={() => setSources(true)} />
          {clientWs && (
            <div className="mt-1.5 flex justify-center">
              <div className="pointer-events-auto max-w-full truncate rounded-full border border-violet-300/25 bg-[#0a1018]/92 px-3 py-1 text-[11px] text-violet-100 shadow-lg backdrop-blur-md" title={ws.label}>
                Example workspace · scoped to {snap.assets.map((a) => a.name).join(", ") || "no assets in the data"} · other clients’ assets and data are not visible
              </div>
            </div>
          )}
        </div>

        {/* lewa kolumna */}
        {forensics ? (
          <div className={`absolute bottom-[104px] left-4 ${colTop} w-[min(480px,calc(100vw-2rem))] ${selected ? "max-lg:hidden" : ""}`}>
            <ForensicsPanel
              mission={mission}
              onMission={(m) => {
                if (fReplay && (m.asset !== mission.asset || m.seg !== mission.seg || m.from !== mission.from || m.to !== mission.to)) closePreview(false);
                setMission(m);
              }}
              rows={rows}
              from={fFrom}
              to={fTo}
              bufferKm={bufferKm}
              picking={picking}
              pickFirst={!!pick}
              onPicking={(on) => {
                setPicking(on);
                setPick(null);
              }}
              selectedKey={fReplay ? selKey : null}
              onSelectRow={selectRow}
              onPreset={applyPreset}
              onExport={exportEvidence}
              onSources={() => setSources(true)}
              replayT={fReplay ? ui.pt : null}
            />
          </div>
        ) : (
          <div className={`absolute bottom-[104px] left-4 ${colTop} w-[300px] ${selected ? "max-lg:hidden" : ""} ${preview ? "hidden" : ""}`}>
            <Sidebar layers={layers} onLayers={setLayers} basemap={basemap} onBasemap={setBasemap} selectedId={selectedId} onSelect={selectShip} onHover={(id) => mapApi.current?.hoverShip(id)} mission={mission} onAsset={onAsset} darkId={darkId} onSelectDark={selectDark} />
          </div>
        )}

        {preview && previewKind === "incident" && (
          <div className={`absolute bottom-[104px] left-4 ${colTop} w-[min(400px,calc(100vw-2rem))]`}>
            <IncidentPanel inc={preview} t={ui.pt} onClose={() => closePreview()} onSeek={pSeek} />
          </div>
        )}

        {/* prawa kolumna */}
        {selected && !preview && (
          <div className={`absolute bottom-[104px] right-4 ${colTop} w-[min(400px,calc(100vw-2rem))]`}>
            <ShipPanel
              ship={selected}
              mission={mission}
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

        {darkCard && !selected && !preview && (
          <div className={`absolute bottom-[104px] right-4 ${colTop} w-[min(400px,calc(100vw-2rem))]`}>
            <DarkCardPanel card={darkCard} onClose={() => setDarkId(null)} />
          </div>
        )}

        {/* HUD replay w trybie śledczym: SOG i pochodzenie śladu */}
        {fReplay && preview && pst && (
          <div className={`absolute left-1/2 ${colTop} -translate-x-1/2 max-lg:hidden min-[1400px]:left-[calc(50%+250px)]`}>
            <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-orange-300/25 bg-[#0a1018]/92 py-1.5 pl-4 pr-1.5 shadow-xl backdrop-blur-md">
              <span className="h-2 w-2 animate-pulse rounded-full bg-orange-400" />
              <span className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-200">Forensics replay</span>
              <span className="whitespace-nowrap text-[13px] font-medium text-white">{shipById[preview.shipId].name}</span>
              <span className="whitespace-nowrap font-mono text-[12px] tabular-nums text-slate-300">SOG {f1(pst.sog)} kn</span>
              {preview.trackReconstructed && (
                <button
                  onClick={() => setSources(true)}
                  className="whitespace-nowrap rounded-full border border-orange-300/40 bg-orange-400/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-orange-100 hover:bg-orange-400/25"
                >
                  Reconstructed from public reports · sources
                </button>
              )}
              <button onClick={() => closePreview()} className="rounded-full bg-white/5 px-3 py-1 text-[12px] text-slate-300 hover:bg-white/15">
                End
              </button>
            </div>
          </div>
        )}

        {/* HUD replay z bliska */}
        {followShip && fst && !preview && (
          <div className={`absolute left-1/2 ${colTop} -translate-x-1/2 max-[1100px]:hidden`}>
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
          {preview && fReplay ? (
            <Timeline
              pinned={false}
              snapshotLabel={snapLabel}
              playing={pPlaying}
              speed={pSpeed}
              speeds={REPLAY_SPEEDS}
              t={ui.pt}
              start={preview.track[0].t}
              end={preview.track[preview.track.length - 1].t}
              markers={fvMarkers}
              accent="red"
              hideBehind
              onPlay={pToggle}
              onSeek={pSeek}
              onSpeed={(sp) => {
                if (pclock.current) pclock.current.speed = sp;
                setPSpeed(sp);
              }}
              left={
                <div className="flex flex-col">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-orange-300">Forensics</span>
                  <button onClick={() => closePreview()} className="mt-0.5 rounded-lg border border-white/10 px-2.5 py-1 text-[12px] text-slate-200 hover:bg-white/10">
                    ← Back
                  </button>
                </div>
              }
            />
          ) : preview ? (
            <Timeline
              pinned={false}
              snapshotLabel={snapLabel}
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
              onSpeed={(sp) => {
                if (pclock.current) pclock.current.speed = sp;
                setPSpeed(sp);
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
              snapshotLabel={snapLabel}
              playing={playing}
              speed={speed}
              speeds={SPEEDS}
              t={ui.t}
              start={ui.start}
              end={ui.end}
              markers={mainMarkers}
              onPlay={togglePlay}
              onSeek={seek}
              onSpeed={(sp) => {
                clock.current.speed = sp;
                setSpeed(sp);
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
                  <div className="flex flex-col max-sm:hidden">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400">Replay — before snapshot</span>
                    <div role="radiogroup" aria-label="Replay range" className="mt-0.5 flex rounded-lg border border-white/10 p-0.5">
                      {RANGES.map((h) => (
                        <button
                          key={h}
                          role="radio"
                          aria-checked={rangeH === h}
                          title={pinned ? `Start a ${h} h replay before the snapshot` : `Replaying ${h} h before the snapshot`}
                          onClick={() => (closeUp ? closeUpReplay(h) : startReplay(h))}
                          className={`rounded-md px-2.5 py-0.5 text-[12px] font-medium transition ${
                            rangeH === h
                              ? pinned
                                ? "text-cyan-100 ring-1 ring-inset ring-cyan-300/50"
                                : "bg-cyan-400/25 text-cyan-50 ring-1 ring-inset ring-cyan-300/50"
                              : "text-slate-300 hover:bg-white/5 hover:text-white"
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
          <div className={`absolute left-1/2 ${colTop} z-30 -translate-x-1/2`}>
            <div
              className="rounded-xl border bg-[#0a1018]/95 px-4 py-2.5 text-[13px] text-slate-100 shadow-2xl backdrop-blur"
              style={{ borderColor: toast.color + "66" }}
            >
              {toast.text}
            </div>
          </div>
        )}

        {sources && <SourcesModal onClose={() => setSources(false)} only={preview && fReplay ? shipById[preview.shipId]?.benchmark?.windowId : null} />}
      </div>
    </main>
  );
}
