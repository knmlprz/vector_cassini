"use client";

import { useMemo, useState } from "react";
import { isAlert } from "@/lib/data/snapshot";
import { ASSET_COLOR, BEHAVIOUR_BASIS, SCORE_CAP, DARK_CAVEAT, DARK_SECTION_LABEL, HS_LEGEND, SAR_ECHO_COLOR, SAR_ECHO_LABEL, SHIP_COLOR, riskLevel, satLabel } from "@/lib/labels";
import { f2, fmtUTC } from "@/lib/time";
import { BASEMAPS, BATHY_LEGEND, type BasemapId } from "@/lib/basemap";
import { TRAP_COLOR, TRAP_LABEL, groupPasses, passesInWindows, windowLabel, windowsAt } from "@/lib/data/context";
import type { TrapType } from "@/lib/data/contract";
import type { Layers } from "./MapView";
import type { Mission } from "@/lib/mission";
import { episodeOnAsset } from "@/lib/forensics/rank";
import { alertInfo, behaviourCap, riskColor, type InfraKind } from "@/lib/alerts";
import type { Vessel } from "@/lib/types";
import { isClientWorkspace } from "@/lib/workspace";
import { useSnapshot, useWorkspace } from "./SnapshotContext";
import { assetLabel } from "./SarEvidence";

interface Props {
  layers: Layers;
  onLayers: (l: Layers) => void;
  basemap: BasemapId;
  onBasemap: (b: BasemapId) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  mission: Mission;
  /** Zmiana chronionego obiektu z nagłówka listy ("all" = cały Bałtyk). */
  onAsset: (id: string) => void;
  /** Wybrana karta dark vessel (echo Sentinel-1 bez AIS). */
  darkId: string | null;
  onSelectDark: (id: string) => void;
}

/** Czy statek dotyczy obiektu: epizod z pipeline'u na obiekcie (albo jego linii) lub incydent na nim. */
export function relatesToAsset(s: Vessel, asset: { id: string; lineIds: string[] }): boolean {
  return s.episodes.some((e) => episodeOnAsset(e, asset)) || s.incidents.some((i) => i.assetIds.includes(asset.id));
}

type SortKey = "score" | "behaviour" | "distance" | "recent";
type BasisFilter = "all" | "backed" | "position";
type RiskFilter = "all" | "high";
type KindFilter = "all" | InfraKind;

const SORT_LABEL: Record<SortKey, string> = { score: "Risk score", behaviour: "Behaviour-backed first", distance: "Closest approach", recent: "Most recent" };
const KIND_FILTERS: [KindFilter, string][] = [
  ["all", "All"],
  ["power", "Power"],
  ["telecom", "Telecom"],
  ["gas", "Pipeline"],
];

const LS_LAYERS_OPEN = "vector.layersOpen";

export default function Sidebar({ layers, onLayers, basemap, onBasemap, selectedId, onSelect, onHover, mission, onAsset, darkId, onSelectDark }: Props) {
  const snap = useSnapshot();
  const th = snap.config.thresholds;
  const asset = mission.asset === "all" ? null : snap.assetById[mission.asset] ?? null;
  // przestrzeń klienta: alerty tylko z epizodem albo incydentem na obiektach klienta
  const clientWs = isClientWorkspace(useWorkspace().ws);
  const allLabel = clientWs ? "All workspace assets" : "All Baltic";
  const [sort, setSort] = useState<SortKey>("score");
  const [riskF, setRiskF] = useState<RiskFilter>("all");
  const [kindF, setKindF] = useState<KindFilter>("all");
  const [basisF, setBasisF] = useState<BasisFilter>("all");
  const [layersOpen, setLayersOpenState] = useState(() => typeof window !== "undefined" && localStorage.getItem(LS_LAYERS_OPEN) === "1");
  const setLayersOpen = (v: boolean) => {
    setLayersOpenState(v);
    localStorage.setItem(LS_LAYERS_OPEN, v ? "1" : "0");
  };
  const [legend, setLegend] = useState(false);

  const all = useMemo(
    () => snap.ships.filter((s) => isAlert(s, snap) && (asset ? relatesToAsset(s, asset) : !clientWs || snap.assets.some((a) => relatesToAsset(s, a)))).map((s) => ({ s, info: alertInfo(s, snap.seabed, snap.t, asset, behaviourCap(snap.config)) })),
    [snap, asset, clientWs],
  );
  // Domyślnie wyłącznie po Cable Risk Score (remisy: bliżej obiektu wyżej); inne sortowanie wybiera operator.
  const alerts = useMemo(() => {
    const dist = (m: number | null) => m ?? Infinity;
    const list = all.filter(
      ({ s, info }) =>
        (riskF === "all" || s.risk.score >= th.high) &&
        (!!asset || kindF === "all" || info.kind === kindF) &&
        (basisF === "all" || (basisF === "backed") !== info.behaviourMissing),
    );
    return list.sort((a, b) => {
      // tylko kolejność listy: wynik bez zmian, alerty z policzonym zachowaniem przed alertami „z samego położenia”
      if (sort === "behaviour") return Number(a.info.behaviourMissing) - Number(b.info.behaviourMissing) || b.s.risk.score - a.s.risk.score;
      if (sort === "distance") return dist(a.info.minDistM) - dist(b.info.minDistM) || b.s.risk.score - a.s.risk.score;
      if (sort === "recent") return (b.info.lastT ?? -Infinity) - (a.info.lastT ?? -Infinity) || b.s.risk.score - a.s.risk.score;
      return b.s.risk.score - a.s.risk.score || dist(a.info.minDistM) - dist(b.info.minDistM);
    });
  }, [all, sort, riskF, kindF, basisF, th.high, asset]);
  // echa bez AIS przy obiekcie (karty dark vessel z pipeline'u): przy jednym obiekcie tylko jego linie
  const darkCards = useMemo(
    () => (snap.sar?.darkCards ?? []).filter((c) => !asset || c.assetId === asset.id || asset.lineIds.includes(c.assetId)).sort((a, b) => b.peakDb - a.peakDb),
    [snap, asset, clientWs],
  );
  const darkAll = snap.sar?.darkCards.length ?? 0;
  const backedCount = useMemo(() => all.filter(({ info }) => !info.behaviourMissing).length, [all]);
  const cappedCount = useMemo(() => all.filter(({ info }) => info.capped).length, [all]);
  const cap = behaviourCap(snap.config);
  const highCount = useMemo(() => all.filter(({ s }) => s.risk.score >= th.high).length, [all, th.high]);

  const cables = snap.assets.filter((a) => a.kind !== "gas").length;
  const pipes = snap.assets.filter((a) => a.kind === "gas").length;
  const missingNote = snap.seabed.missing.length
    ? ` Missing from sources: ${snap.seabed.missing.map((m) => m.name).join(", ")}.`
    : "";
  const snapWindows = snap.sarCatalog ? windowsAt(snap.sarCatalog.windows, snap.t) : [];
  const sarCount = snap.sarCatalog ? groupPasses(passesInWindows(snap.sarCatalog, snapWindows.map((w) => w.id))).length : 0;
  const toggle = (k: keyof Layers) => onLayers({ ...layers, [k]: !layers[k] });

  const cableSwatch = (
    <span className="flex flex-col gap-[3px]">
      <span className="h-[2px] w-4 rounded" style={{ background: ASSET_COLOR.power }} />
      <span className="h-0 w-4" style={{ borderTop: `2px dashed ${ASSET_COLOR.telecom}` }} />
    </span>
  );
  const pipeSwatch = <span className="h-[3px] w-4 rounded" style={{ background: ASSET_COLOR.gas }} />;
  const seabedSwatch = (
    <span className="flex flex-col gap-[3px] opacity-80">
      <span className="h-[1.5px] w-4 rounded" style={{ background: ASSET_COLOR.power }} />
      <span className="h-[1.5px] w-4 rounded" style={{ background: ASSET_COLOR.gas }} />
    </span>
  );
  const trapSwatch = (
    <span className="flex gap-[3px]">
      <span className="h-2.5 w-2 rounded-sm border" style={{ borderColor: TRAP_COLOR.anchorage, background: `${TRAP_COLOR.anchorage}33` }} />
      <span className="h-2.5 w-2 rounded-sm border" style={{ borderColor: TRAP_COLOR.wind_farm, background: `${TRAP_COLOR.wind_farm}33` }} />
    </span>
  );
  const sarSwatch = <span className="h-2.5 w-4 rounded-sm border border-dashed border-cyan-300/80 bg-cyan-300/10" />;
  const waveSwatch = <span className="h-2.5 w-4 rounded-sm" style={{ background: HS_LEGEND }} />;

  const layerDefs: { k: keyof Layers; label: string; title?: string; count: number | string; swatch: React.ReactNode }[] = [
    { k: "ships", label: "Vessels (AIS)", count: snap.ships.length, swatch: <ShipSwatch /> },
    { k: "cables", label: "Protected cables", title: `Assets from the config/assets.json registry; routes from sources.${missingNote}`, count: cables, swatch: cableSwatch },
    { k: "pipes", label: "Protected pipelines", title: `Assets from the config/assets.json registry; routes from sources.${missingNote}`, count: pipes, swatch: pipeSwatch },
    {
      k: "seabed",
      label: "Other infrastructure",
      title: "EMODnet Human Activities (DE cables, pipelines) · HELCOM (Maritime Office permits, PL) · TeleGeography (telecom cables, schematic, CC BY-NC-SA)",
      count: snap.seabed.lines.length,
      swatch: seabedSwatch,
    },
    {
      k: "traps",
      label: "Normal-traffic zones",
      title: `Places where slow movement over a cable is normal (traps.geojson). Zero the score: ${snap.config.traps.zeroing_types.map((t) => TRAP_LABEL[t]).join(", ")}. Context only: ${snap.config.traps.context_types.map((t) => TRAP_LABEL[t]).join(", ")}. Sources: EMODnet HA, OpenSeaMap (ODbL).`,
      count: snap.traps.length,
      swatch: trapSwatch,
    },
    {
      k: "sar",
      label: "Sentinel-1 passes",
      title: `Real IW GRD passes from the CDSE catalogue (sar_passes.json) for the config/windows.json window of the timeline or the open incident. Snapshot windows: ${snapWindows.map(windowLabel).join(", ") || "none"}. ${snap.sarCatalog ? snap.sarCatalog.license : "sar_passes.json missing or invalid: layer hidden."}`,
      count: snap.sarCatalog ? sarCount : "—",
      swatch: sarSwatch,
    },
    ...(snap.sar
      ? [{
          k: "sarEchoes" as const,
          label: "Sentinel-1 echoes (snapshot)",
          title: `Ship echoes detected on Sentinel-1 scenes taken inside the AIS snapshot, matched to AIS interpolated to the acquisition time (sar_detections.json). ${snap.sar.license}`,
          count: snap.sar.scenes.reduce((n, s) => n + s.echoes.length, 0),
          swatch: <span className="h-2.5 w-2.5 rounded-full border-[1.5px]" style={{ borderColor: SAR_ECHO_COLOR.matched, background: SAR_ECHO_COLOR.matched + "22" }} />,
        }]
      : []),
    ...(snap.seaState
      ? [{ k: "waves" as const, label: "Wave height Hs (model)", title: `Copernicus Marine Baltic wave model (sea_state.json), one grid time per window. ${snap.seaState.license}`, count: "m", swatch: waveSwatch }]
      : []),
  ];

  return (
    <div className="pointer-events-auto flex max-h-full flex-col gap-3">
      {/* warstwy: domyślnie zwinięte do paska ikon, żeby Triage miał miejsce */}
      <div className="shrink-0 rounded-2xl border border-white/10 bg-[#0a1018]/90 p-2 shadow-2xl shadow-black/50 backdrop-blur-md">
        <div className="flex items-center gap-1 px-1">
          <button
            onClick={() => setLayersOpen(!layersOpen)}
            aria-expanded={layersOpen}
            className="section-title flex items-center gap-1.5 rounded-lg px-1.5 py-1.5 hover:bg-white/5 hover:text-slate-200"
          >
            <span className={`inline-block transition ${layersOpen ? "rotate-90" : ""}`}>›</span>
            Layers
          </button>
          {!layersOpen && (
            <div className="flex min-w-0 flex-1 items-center gap-0.5">
              {layerDefs.map((d) => (
                <button
                  key={d.k}
                  onClick={() => toggle(d.k)}
                  title={`${d.label}: ${layers[d.k] ? "on" : "off"}`}
                  aria-label={d.label}
                  role="switch"
                  aria-checked={layers[d.k]}
                  className={`grid h-7 w-7 place-items-center rounded-lg transition hover:bg-white/10 ${layers[d.k] ? "bg-white/[0.06] opacity-100" : "opacity-35"}`}
                >
                  {d.swatch}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => setLegend((v) => !v)}
            aria-expanded={legend}
            className={`ml-auto shrink-0 rounded-lg border px-2 py-1 text-[11.5px] font-medium transition ${
              legend ? "border-cyan-300/40 bg-cyan-400/15 text-cyan-100" : "border-white/15 text-slate-300 hover:bg-white/5 hover:text-white"
            }`}
          >
            Legend
          </button>
        </div>

        {layersOpen && (
          <div className="mt-1">
            {layerDefs.map((d) => (
              <LayerRow key={d.k} on={layers[d.k]} onClick={() => toggle(d.k)} label={d.label} title={d.title} count={d.count} swatch={d.swatch} />
            ))}
            {layers.waves && snap.seaState && (
              <div className="mx-2 mb-1 flex items-center gap-2 text-[11px] text-slate-400">
                <span>0 m</span>
                <span className="h-1.5 flex-1 rounded-full" style={{ background: HS_LEGEND }} />
                <span>3.5 m</span>
              </div>
            )}
          </div>
        )}

        {/* podkład: zawsze widoczny (także przy zwiniętych warstwach), jeden rząd przycisków */}
        <div className="mx-1 mt-1.5 border-t border-white/[0.06] pt-1.5" role="group" aria-label="Basemap">
          <div className="flex gap-0.5 rounded-lg border border-white/10 p-0.5">
            {BASEMAPS.map((b) => (
              <button
                key={b.id}
                title={`Basemap: ${b.source}`}
                aria-pressed={basemap === b.id}
                onClick={() => onBasemap(b.id)}
                className={`flex-auto whitespace-nowrap rounded-md px-1 py-1 text-[11px] font-medium transition ${
                  basemap === b.id ? "bg-cyan-400/20 text-cyan-100" : "text-slate-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
          {layersOpen && BATHY_LEGEND[basemap] && (
            <div className="mx-1 mt-1.5 flex items-center gap-2 text-[11px] text-slate-400">
              <span>deep</span>
              <span className="h-1.5 flex-1 rounded-full" style={{ background: BATHY_LEGEND[basemap] }} />
              <span>shallow</span>
            </div>
          )}
        </div>

        {legend && (
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.06] px-2 pb-1 pt-2.5 text-[11.5px] text-slate-300">
            <span className="section-title col-span-2">Vessel type (icon colour)</span>
            {(
              [
                ["cargo", "Cargo"],
                ["tanker", "Tanker"],
                ["passenger", "Ferry"],
                ["fishing", "Fishing"],
                ["other", "Tug / other"],
              ] as const
            ).map(([k, l]) => (
              <span key={k} className="flex items-center gap-1.5">
                <ShipSwatch color={SHIP_COLOR[k]} />
                {l}
              </span>
            ))}
            <span className="section-title col-span-2 mt-1">Risk</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border-[1.5px] border-red-500 shadow-[0_0_6px_rgba(239,68,68,.7)]" />High (ring)</span>
            <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-amber-400" />Medium (dot)</span>
            <span className="flex items-center gap-1.5"><span className="font-mono text-[9px] font-bold text-red-300">AIS OFF</span>No AIS</span>
            <span className="col-span-2 mt-0.5 flex items-center gap-2">
              <span className="h-1.5 flex-1 rounded-full" style={{ background: `linear-gradient(90deg, ${riskColor(th.alert, th)}, ${riskColor(th.high, th)}, ${riskColor(1, th)})` }} />
              <span className="font-mono text-[11px] text-slate-400">{f2(th.alert)} → 1.00</span>
            </span>
            <span className="section-title col-span-2 mt-1">Infrastructure &amp; zones</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2" style={{ background: ASSET_COLOR.power }} />Power cable</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2" style={{ background: ASSET_COLOR.telecom }} />Telecom cable</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2" style={{ background: ASSET_COLOR.gas }} />Pipeline</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 border border-dashed border-cyan-300 bg-cyan-300/10" />Sentinel-1 footprint</span>
            {snap.sar && (
              <>
                <span className="section-title col-span-2 mt-1">Sentinel-1 echoes</span>
                {(Object.keys(SAR_ECHO_COLOR) as (keyof typeof SAR_ECHO_COLOR)[]).map((k) => (
                  <span key={k} className="col-span-2 flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full border-[1.5px]" style={{ borderColor: SAR_ECHO_COLOR[k], background: SAR_ECHO_COLOR[k] + "33" }} />
                    {SAR_ECHO_LABEL[k]}
                  </span>
                ))}
              </>
            )}
            {(Object.keys(TRAP_COLOR) as TrapType[]).map((k) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border" style={{ borderColor: TRAP_COLOR[k], background: `${TRAP_COLOR[k]}33` }} />
                {TRAP_LABEL[k] === "traffic separation scheme (TSS)" ? "TSS" : TRAP_LABEL[k] === "platform safety zone" ? "Platform zone" : TRAP_LABEL[k][0].toUpperCase() + TRAP_LABEL[k].slice(1)}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* alerty */}
      <div className="flex min-h-0 flex-1 flex-col rounded-2xl border border-white/10 bg-[#0a1018]/90 shadow-2xl shadow-black/50 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3">
          <label className="flex min-w-0 flex-1 items-center gap-1.5" title={asset ? `Alerts with a pipeline episode or incident on ${asset.name}` : "All alerts in the snapshot"}>
            <span className="section-title shrink-0">Triage ·</span>
            <select
              aria-label="Protected asset"
              value={mission.asset}
              onChange={(e) => onAsset(e.target.value)}
              className="min-w-0 max-w-[170px] flex-1 truncate rounded-md border border-cyan-300/25 bg-[#0d1520] px-1.5 py-0.5 text-[12px] font-semibold text-cyan-100 outline-none focus:border-cyan-300/60"
            >
              {snap.assets
                .filter((a) => a.parts.length > 0)
                .map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              <option value="all">{allLabel}</option>
            </select>
          </label>
          <span className="shrink-0 font-mono text-[11px] text-slate-400" title={`${highCount} at or above the high threshold (${f2(th.high)})`}>
            <span className="text-red-300">{highCount}</span> high · <span className="text-slate-200">{all.length}</span>
          </span>
        </div>

        {/* sortowanie i filtry */}
        <div className="space-y-1.5 border-b border-white/[0.06] px-4 pb-2.5">
          <div className="flex items-center gap-2">
            <label className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-slate-400">
              Sort
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="min-w-0 flex-1 rounded-md border border-white/10 bg-[#0d1520] px-1.5 py-0.5 text-[12px] text-slate-100 outline-none focus:border-cyan-300/50"
              >
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                  <option key={k} value={k}>{SORT_LABEL[k]}</option>
                ))}
              </select>
            </label>
            <Seg
              value={riskF}
              onChange={setRiskF}
              options={[["all", "All"], ["high", `≥ ${f2(th.high)}`]]}
              title="Risk filter"
            />
          </div>
          {/* typ infrastruktury ma sens tylko dla całego Bałtyku; przy jednym obiekcie to szum */}
          {!asset && <Seg value={kindF} onChange={setKindF} options={KIND_FILTERS} title="Infrastructure type" wide />}
          <Seg
            value={basisF}
            onChange={setBasisF}
            options={[
              ["all", "Any basis"],
              ["backed", `${BEHAVIOUR_BASIS.backed.short} ${backedCount}`],
              ["position", `Position ${all.length - backedCount}`],
            ]}
            title="What the alert rests on: computed AIS behaviour, or position alone (behaviour not computable from sparse AIS, neutral 0.50)"
            wide
          />
        </div>

        {snap.sar && (
          <div className="border-b border-white/[0.06] px-2 py-2">
            <div className="flex items-center justify-between px-2 pb-1">
              <span className="section-title" title={DARK_CAVEAT}>{DARK_SECTION_LABEL}</span>
              <span className="font-mono text-[11px] text-slate-400" title="Dark vessel candidates for this asset · in the whole snapshot">
                <span className={darkCards.length ? "text-red-300" : ""}>{darkCards.length}</span> · {darkAll}
              </span>
            </div>
            {darkCards.length === 0 ? (
              <div className="px-2 text-[11.5px] leading-snug text-slate-400">
                {asset
                  ? `No Sentinel-1 echo without AIS near ${asset.name} in the ${snap.sar.scenes.length ? "snapshot passes" : "snapshot"}.${darkAll ? ` ${darkAll} elsewhere: pick “${allLabel}”.` : ""}`
                  : "No Sentinel-1 echo without AIS near an asset in the snapshot passes."}
              </div>
            ) : (
              <ul className="space-y-0.5">
                {darkCards.map((c) => {
                  const name = assetLabel(snap, c.assetId);
                  return (
                    <li key={c.id}>
                      <button
                        onClick={() => onSelectDark(c.id)}
                        className={`flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition ${darkId === c.id ? "bg-white/10" : "hover:bg-white/[0.05]"}`}
                      >
                        <span className="grid h-8 w-11 shrink-0 place-items-center rounded-lg border text-[9.5px] font-semibold uppercase leading-tight tracking-wide" style={{ borderColor: SAR_ECHO_COLOR.dark + "66", color: SAR_ECHO_COLOR.dark, background: SAR_ECHO_COLOR.dark + "1a" }}>
                          no<br />AIS
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-medium text-slate-100">Echo ~{c.lengthM} m · {c.assetDistanceM} m from {name}</span>
                          <span className="block truncate text-[11px] text-slate-400">{satLabel(snap.sar?.scenes.find((s) => s.id === c.sceneId)?.platform)} · {fmtUTC(c.t, false)} UTC · {c.peakDb.toFixed(1)} dB · review</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        <div className="flex gap-3 px-4 pb-1 pt-2 text-center text-[10px] uppercase tracking-wider text-slate-400">
          <span className="w-11" title={cap != null ? SCORE_CAP.hint(f2(cap), f2(th.high)) : undefined}>score</span>
          <span className="flex-1 text-left">vessel · reason</span>
        </div>
        <ul className="scroll-thin min-h-0 overflow-y-auto px-2 pb-2" onMouseLeave={() => onHover(null)}>
          {alerts.length === 0 && (
            <li className="px-2 py-3 text-[12px] text-slate-400">{all.length ? "No alerts match the filters." : "No alerts on this asset in the snapshot."}</li>
          )}
          {alerts.map(({ s, info }) => {
            const c = riskColor(s.risk.score, th);
            const lvl = riskLevel(s.risk.score, th);
            return (
              <li key={s.id}>
                <button
                  onClick={() => onSelect(s.id)}
                  onMouseEnter={() => onHover(s.id)}
                  onFocus={() => onHover(s.id)}
                  onBlur={() => onHover(null)}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${
                    selectedId === s.id ? "bg-white/10" : "hover:bg-white/[0.05]"
                  }`}
                >
                  <span
                    title={`Cable Risk Score ${f2(s.risk.score)} · ${lvl.label} risk${
                      info.capped && cap != null
                        ? `. ${SCORE_CAP.hint(f2(cap), f2(th.high))}`
                        : info.behaviourMissing
                          ? ". Behaviour features not computed: they count as neutral 0.50."
                          : ""
                    }`}
                    className={`relative grid h-9 w-11 shrink-0 place-items-center rounded-lg font-mono font-semibold tabular-nums ${info.capped ? "text-[12px]" : "text-[13px]"}`}
                    style={
                      lvl.label === "high"
                        ? { background: c, color: "#0a1018" }
                        : { background: c + "22", color: c, border: `1px ${info.capped ? "dashed" : "solid"} ${c}${info.capped ? "99" : "66"}` }
                    }
                  >
                    {info.capped ? `≤${f2(s.risk.score)}` : f2(s.risk.score)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="min-w-0 truncate text-[13px] font-medium text-slate-100">{s.name}</span>
                      <BasisTag missing={info.behaviourMissing} count={info.behaviourCount} />
                    </span>
                    <span className="line-clamp-2 text-[11.5px] leading-snug text-slate-400" title={info.reason}>{info.reason}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {all.length > 0 && (
          <div className="border-t border-white/[0.06] px-4 py-2 text-[11px] leading-snug text-slate-400">
            {backedCount} of {all.length} alerts rest on computed AIS behaviour. The rest are position only: behaviour not computable from sparse AIS, counted as neutral {f2(0.5)}.
            {cappedCount > 0 && cap != null && (
              <>
                {" "}
                <span className="text-slate-300">{cappedCount}</span> {cappedCount === 1 ? "score sits" : "scores sit"} at the cap ≤{f2(cap)} (position alone may not reach High); ties are ordered by closest approach.
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Znacznik podstawy alertu: zachowanie policzone (n/4 cech) albo samo położenie. */
function BasisTag({ missing, count }: { missing: boolean; count: number }) {
  const b = missing ? BEHAVIOUR_BASIS.position : BEHAVIOUR_BASIS.backed;
  return (
    <span
      title={`${b.label}. ${b.hint}${missing ? "" : ` Features computed: ${count} of 4.`}`}
      className={`shrink-0 rounded px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide ${
        missing ? "border border-dashed border-slate-500/60 text-slate-400" : "bg-emerald-400/15 text-emerald-200"
      }`}
    >
      {missing ? "position only" : `behaviour ${count}/4`}
    </span>
  );
}

function Seg<T extends string>({ value, onChange, options, title, wide }: { value: T; onChange: (v: T) => void; options: [T, string][]; title: string; wide?: boolean }) {
  return (
    <div role="radiogroup" aria-label={title} title={title} className={`flex rounded-lg border border-white/10 p-0.5 ${wide ? "w-full" : "shrink-0"}`}>
      {options.map(([k, l]) => (
        <button
          key={k}
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11.5px] font-medium transition ${wide ? "flex-1" : ""} ${
            value === k ? "bg-cyan-400/20 text-cyan-50 ring-1 ring-cyan-300/40" : "text-slate-300 hover:bg-white/5 hover:text-white"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function LayerRow({
  on,
  onClick,
  label,
  count,
  swatch,
  title,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  count: number | string;
  swatch: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      role="switch"
      aria-checked={on}
      className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/[0.05]"
    >
      <span className={`grid h-6 w-6 place-items-center transition ${on ? "opacity-100" : "opacity-30"}`}>{swatch}</span>
      <span className={`flex-1 text-[13px] ${on ? "text-slate-100" : "text-slate-400"}`}>{label}</span>
      <span className="font-mono text-[11px] text-slate-400">{count}</span>
      <span className={`relative h-[18px] w-8 rounded-full transition ${on ? "bg-cyan-400/70" : "bg-white/10"}`}>
        <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${on ? "left-[16px]" : "left-[2px]"}`} />
      </span>
    </button>
  );
}

function ShipSwatch({ color = "#86efac" }: { color?: string }) {
  return (
    <svg width="14" height="14" viewBox="-10 -10 20 20" style={{ transform: "rotate(35deg)" }}>
      <path d="M0,-9 L5.2,6.5 L0,3.6 L-5.2,6.5 Z" fill={color} stroke="rgba(0,0,0,.6)" strokeWidth="1.2" />
    </svg>
  );
}
