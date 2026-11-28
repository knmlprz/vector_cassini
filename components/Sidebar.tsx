"use client";

import { useMemo, useState } from "react";
import { isAlert } from "@/lib/data/snapshot";
import { ASSET_COLOR, HS_LEGEND, INCIDENT_LABEL, SHIP_COLOR, riskLevel } from "@/lib/labels";
import { f2, fmtAgo } from "@/lib/time";
import { BASEMAPS, BATHY_LEGEND, type BasemapId } from "@/lib/basemap";
import { TRAP_COLOR, TRAP_LABEL, groupPasses, passesInWindows, windowLabel, windowsAt } from "@/lib/data/context";
import type { TrapType } from "@/lib/data/contract";
import type { Layers } from "./MapView";
import { useSnapshot } from "./SnapshotContext";

interface Props {
  layers: Layers;
  onLayers: (l: Layers) => void;
  basemap: BasemapId;
  onBasemap: (b: BasemapId) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export default function Sidebar({ layers, onLayers, basemap, onBasemap, selectedId, onSelect }: Props) {
  const snap = useSnapshot();
  const alerts = useMemo(() => snap.ships.filter((s) => isAlert(s, snap)).sort((a, b) => b.risk.score - a.risk.score), [snap]);
  const [legend, setLegend] = useState(false);
  const cables = snap.assets.filter((a) => a.kind !== "gas").length;
  const pipes = snap.assets.filter((a) => a.kind === "gas").length;
  const missingNote = snap.seabed.missing.length
    ? ` Missing from sources: ${snap.seabed.missing.map((m) => m.name).join(", ")}.`
    : "";
  const snapWindows = snap.sarCatalog ? windowsAt(snap.sarCatalog.windows, snap.t) : [];
  const sarCount = snap.sarCatalog ? groupPasses(passesInWindows(snap.sarCatalog, snapWindows.map((w) => w.id))).length : 0;
  const toggle = (k: keyof Layers) => onLayers({ ...layers, [k]: !layers[k] });

  return (
    <div className="pointer-events-auto flex max-h-full flex-col gap-3">
      {/* marka */}
      <div className="rounded-2xl border border-white/10 bg-[#0a1018]/90 px-4 py-3.5 shadow-2xl shadow-black/50 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden>
            <circle cx="16" cy="16" r="14.5" stroke="#22d3ee" strokeOpacity=".5" />
            <path d="M6 20c3-2 6-2 10 0s7 2 10 0" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M16 6l4.5 11h-9z" fill="#e2e8f0" />
          </svg>
          <div className="min-w-0 flex-1">
            <div className="whitespace-nowrap font-mono text-[13px] font-semibold tracking-[0.14em] text-white">V.E.C.T.O.R.</div>
            <div className="whitespace-nowrap text-[10.5px] uppercase tracking-[0.14em] text-slate-500">Maritime · Baltic</div>
          </div>
          {snap.synthetic && (
            <span
              title="Vessels and incidents are fictional (scripts/mock/build_mock.ts). Cables, normal-traffic zones and SAR passes come from real sources."
              className="shrink-0 rounded-md border border-amber-300/30 bg-amber-300/10 px-1.5 py-1 text-center text-[9px] font-semibold uppercase leading-tight tracking-wider text-amber-200"
            >
              synthetic<br />vessels
            </span>
          )}
        </div>
      </div>

      {/* warstwy */}
      <div className="rounded-2xl border border-white/10 bg-[#0a1018]/90 p-2 shadow-2xl shadow-black/50 backdrop-blur-md">
        <div className="flex items-center justify-between px-2 pb-1.5 pt-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Layers</span>
          <button onClick={() => setLegend((v) => !v)} className="text-[10.5px] text-slate-500 hover:text-slate-300">
            {legend ? "hide legend" : "legend"}
          </button>
        </div>
        <LayerRow on={layers.ships} onClick={() => toggle("ships")} label="Vessels (AIS)" count={snap.ships.length} swatch={<ShipSwatch />} />
        <LayerRow
          on={layers.cables}
          onClick={() => toggle("cables")}
          label="Protected cables"
          title={`Assets from the config/assets.json registry; routes from sources.${missingNote}`}
          count={cables}
          swatch={
            <span className="flex flex-col gap-[3px]">
              <span className="h-[2px] w-4 rounded" style={{ background: ASSET_COLOR.power }} />
              <span className="h-0 w-4" style={{ borderTop: `2px dashed ${ASSET_COLOR.telecom}` }} />
            </span>
          }
        />
        <LayerRow
          on={layers.pipes}
          onClick={() => toggle("pipes")}
          label="Protected pipelines"
          title={`Assets from the config/assets.json registry; routes from sources.${missingNote}`}
          count={pipes}
          swatch={<span className="h-[3px] w-4 rounded" style={{ background: ASSET_COLOR.gas }} />}
        />
        <LayerRow
          on={layers.seabed}
          onClick={() => toggle("seabed")}
          label="Other infrastructure"
          title="EMODnet Human Activities (DE cables, pipelines) · HELCOM (Maritime Office permits, PL) · TeleGeography (telecom cables, schematic, CC BY-NC-SA)"
          count={snap.seabed.lines.length}
          swatch={
            <span className="flex flex-col gap-[3px] opacity-80">
              <span className="h-[1.5px] w-4 rounded" style={{ background: ASSET_COLOR.power }} />
              <span className="h-[1.5px] w-4 rounded" style={{ background: ASSET_COLOR.gas }} />
            </span>
          }
        />
        <LayerRow
          on={layers.traps}
          onClick={() => toggle("traps")}
          label="Normal-traffic zones"
          title={`Places where slow movement over a cable is normal (traps.geojson). Zero the score: ${snap.config.traps.zeroing_types.map((t) => TRAP_LABEL[t]).join(", ")}. Context only: ${snap.config.traps.context_types.map((t) => TRAP_LABEL[t]).join(", ")}. Sources: EMODnet HA, OpenSeaMap (ODbL).`}
          count={snap.traps.length}
          swatch={
            <span className="flex gap-[3px]">
              <span className="h-2.5 w-2 rounded-sm border" style={{ borderColor: TRAP_COLOR.anchorage, background: `${TRAP_COLOR.anchorage}33` }} />
              <span className="h-2.5 w-2 rounded-sm border" style={{ borderColor: TRAP_COLOR.wind_farm, background: `${TRAP_COLOR.wind_farm}33` }} />
            </span>
          }
        />
        <LayerRow
          on={layers.sar}
          onClick={() => toggle("sar")}
          label="Sentinel-1 passes"
          title={`Real IW GRD passes from the CDSE catalogue (sar_passes.json) for the config/windows.json window of the timeline or the open incident. Snapshot windows: ${snapWindows.map(windowLabel).join(", ") || "none"}. ${snap.sarCatalog ? snap.sarCatalog.license : "sar_passes.json missing or invalid: layer hidden."}`}
          count={snap.sarCatalog ? sarCount : "—"}
          swatch={<span className="h-2.5 w-4 rounded-sm border border-dashed border-cyan-300/80 bg-cyan-300/10" />}
        />
        {snap.seaState && (
          <LayerRow
            on={layers.waves}
            onClick={() => toggle("waves")}
            label="Wave height Hs (model)"
            title={`Copernicus Marine Baltic wave model (sea_state.json), one grid time per window. ${snap.seaState.license}`}
            count="m"
            swatch={<span className="h-2.5 w-4 rounded-sm" style={{ background: HS_LEGEND }} />}
          />
        )}
        {layers.waves && snap.seaState && (
          <div className="mx-2 mb-1 flex items-center gap-2 text-[10.5px] text-slate-500">
            <span>0 m</span>
            <span className="h-1.5 flex-1 rounded-full" style={{ background: HS_LEGEND }} />
            <span>3.5 m</span>
          </div>
        )}
        <div className="mx-2 mb-1 mt-1.5 border-t border-white/[0.06] pt-2.5">
          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Basemap</div>
          <div className={`grid ${BASEMAPS.length % 2 ? "grid-cols-3" : "grid-cols-2"} gap-1 rounded-xl border border-white/10 p-1`}>
            {BASEMAPS.map((b) => (
              <button
                key={b.id}
                title={b.source}
                onClick={() => onBasemap(b.id)}
                className={`rounded-lg px-2 py-1 text-[12px] font-medium transition ${
                  basemap === b.id ? "bg-cyan-400/20 text-cyan-100" : "text-slate-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
          {BATHY_LEGEND[basemap] && (
            <div className="mt-2 flex items-center gap-2 text-[10.5px] text-slate-500">
              <span>deep</span>
              <span className="h-1.5 flex-1 rounded-full" style={{ background: BATHY_LEGEND[basemap] }} />
              <span>shallow</span>
            </div>
          )}
        </div>
        {legend && (
          <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.06] px-2 pb-1 pt-2.5 text-[11px] text-slate-400">
            {(
              [
                ["cargo", "Cargo"],
                ["tanker", "Tanker"],
                ["passenger", "Ferry"],
                ["fishing", "Fishing"],
              ] as const
            ).map(([k, l]) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ background: SHIP_COLOR[k] }} />
                {l}
              </span>
            ))}
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-red-500" />High risk</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-amber-500/70" />Medium risk</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2" style={{ background: ASSET_COLOR.power }} />Power cable</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2" style={{ background: ASSET_COLOR.telecom }} />Telecom cable</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 border border-dashed border-cyan-300 bg-cyan-300/10" />Sentinel-1 footprint</span>
            {(Object.keys(TRAP_COLOR) as TrapType[]).map((k) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border" style={{ borderColor: TRAP_COLOR[k], background: `${TRAP_COLOR[k]}33` }} />
                {TRAP_LABEL[k] === "traffic separation scheme (TSS)" ? "TSS" : TRAP_LABEL[k] === "platform safety zone" ? "Platform zone" : TRAP_LABEL[k][0].toUpperCase() + TRAP_LABEL[k].slice(1)}
              </span>
            ))}
            <span className="flex items-center gap-1.5"><span className="font-mono text-[8px] font-bold text-red-400">AIS OFF</span>No AIS</span>
          </div>
        )}
      </div>

      {/* alerty */}
      <div className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-[#0a1018]/90 shadow-2xl shadow-black/50 backdrop-blur-md">
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Triage · alerts</span>
          <span className="rounded-full bg-red-500/20 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-red-200">{alerts.length}</span>
        </div>
        <ul className="scroll-thin min-h-0 overflow-y-auto px-2 pb-2">
          {alerts.map((s) => {
            const inc = s.incidents[0];
            const lvl = riskLevel(s.risk.score, snap.config.thresholds);
            return (
              <li key={s.id}>
                <button
                  onClick={() => onSelect(s.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${
                    selectedId === s.id ? "bg-white/10" : "hover:bg-white/[0.05]"
                  }`}
                >
                  <span
                    className="grid h-9 w-11 shrink-0 place-items-center rounded-lg font-mono text-[13px] font-semibold tabular-nums"
                    style={{ background: lvl.color + "22", color: lvl.color, border: `1px solid ${lvl.color}44` }}
                  >
                    {f2(s.risk.score)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium text-slate-100">{s.name}</span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {inc ? `${INCIDENT_LABEL[inc.type]} · ${inc.ongoing ? "ongoing" : fmtAgo(snap.t - inc.end)}` : "—"}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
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
      className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-white/[0.05]"
    >
      <span className={`grid h-6 w-6 place-items-center transition ${on ? "opacity-100" : "opacity-30"}`}>{swatch}</span>
      <span className={`flex-1 text-[13px] ${on ? "text-slate-100" : "text-slate-500"}`}>{label}</span>
      <span className="font-mono text-[11px] text-slate-500">{count}</span>
      <span className={`relative h-[18px] w-8 rounded-full transition ${on ? "bg-cyan-400/70" : "bg-white/10"}`}>
        <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${on ? "left-[16px]" : "left-[2px]"}`} />
      </span>
    </button>
  );
}

function ShipSwatch() {
  return (
    <svg width="14" height="14" viewBox="-10 -10 20 20" style={{ transform: "rotate(35deg)" }}>
      <path d="M0,-9 L5.2,6.5 L0,3.6 L-5.2,6.5 Z" fill="#86efac" />
    </svg>
  );
}
