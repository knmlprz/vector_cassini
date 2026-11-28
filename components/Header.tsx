"use client";

import { useState } from "react";
import { fmtDayMonth, fmtUTC } from "@/lib/time";
import type { Mission } from "@/lib/mission";
import { withRole } from "@/lib/mission";
import { RESPONSE, ROLE_IDS, UNIT_IDS, type RoleId, type UnitId } from "@/lib/response/units";
import { UNIT_SHORT } from "@/lib/labels";
import { useSnapshot } from "./SnapshotContext";

interface Props {
  mission: Mission;
  onMission: (m: Mission) => void;
  /** Na ekranie jest trasa odtworzona (replay benchmarku) → odznaka RECONSTRUCTED. */
  reconstructed: boolean;
  onSources: () => void;
}

/** Nagłówek: snapshot (nigdy „live”), wersja configu i commit, odznaki pochodzenia danych, konfigurator misji. */
export default function Header({ mission, onMission, reconstructed, onSources }: Props) {
  const snap = useSnapshot();
  const [sheet, setSheet] = useState(false);
  const commit = snap.manifest?.git.commit;
  const dirty = snap.manifest?.git.dirty;
  const synthetic = snap.synthetic || snap.manifestSynthetic;
  const t = snap.manifestT ?? snap.t;

  return (
    <div className="pointer-events-auto relative">
      <div className="flex h-[52px] items-center gap-2 rounded-2xl sm:gap-3 border border-white/10 bg-[#0a1018]/92 px-3 shadow-2xl shadow-black/50 backdrop-blur-md sm:px-4">
        <div className="flex shrink-0 items-center gap-2 max-sm:hidden">
          <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden>
            <circle cx="16" cy="16" r="14.5" stroke="#22d3ee" strokeOpacity=".5" />
            <path d="M6 20c3-2 6-2 10 0s7 2 10 0" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M16 6l4.5 11h-9z" fill="#e2e8f0" />
          </svg>
          <span className="hidden font-mono text-[12.5px] font-semibold tracking-[0.14em] text-white md:inline">V.E.C.T.O.R.</span>
        </div>
        <div className="h-7 w-px shrink-0 bg-white/10 max-sm:hidden" />

        <div
          className="min-w-0 leading-tight max-sm:flex-1"
          title={[
            `Track window from ${fmtUTC(snap.windowStart, false)} UTC`,
            commit ? `data from commit ${commit.slice(0, 10)}${dirty ? " (with uncommitted changes)" : ""}` : "no commit information",
            ...snap.warnings,
          ].join("\n")}
        >
          <div className="truncate whitespace-nowrap text-[11.5px] max-sm:text-[10.5px]">
            <span className="font-semibold uppercase tracking-[0.12em] text-slate-400 max-sm:tracking-normal">Snapshot · </span>
            <span className="font-mono tabular-nums text-white">
              {fmtDayMonth(t)}
              <span className="max-sm:hidden">.{new Date(t).getUTCFullYear()}</span> {fmtUTC(t, false)} UTC
            </span>
            {snap.warnings.length > 0 && <span className="ml-1.5 text-amber-300" aria-label="warnings">⚠</span>}
          </div>
          <div className="truncate whitespace-nowrap font-mono text-[10px] text-slate-500">
            config {snap.config.version}
            {snap.config.frozen ? " frozen" : " draft"} · {commit ? commit.slice(0, 7) : "no commit"}
            {dirty ? "*" : ""}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {synthetic && (
            <span
              title="Vessels and incidents are sample data (scripts/mock/build_mock.ts)."
              className="rounded-md border border-amber-300/30 bg-amber-300/10 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-amber-200"
            >
              Synthetic
            </span>
          )}
          {reconstructed && (
            <button
              onClick={onSources}
              title="Track reconstructed from public reports, not recorded AIS. Click for the sources."
              className="rounded-md border border-orange-300/40 bg-orange-400/15 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-orange-200 hover:bg-orange-400/25"
            >
              <span className="max-sm:hidden">Reconstructed</span>
              <span className="sm:hidden">Recon.</span>
            </button>
          )}
        </div>

        <div className="flex-1 max-sm:hidden" />

        <div className="hidden min-[1400px]:block">
          <MissionControls mission={mission} onMission={onMission} layout="row" />
        </div>

        <button
          onClick={() => setSheet((v) => !v)}
          aria-expanded={sheet}
          className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition min-[1400px]:hidden ${
            sheet ? "border-cyan-300/40 bg-cyan-400/15 text-cyan-100" : "border-white/10 text-slate-200 hover:bg-white/10"
          }`}
        >
          Mission <span className="text-slate-500 max-sm:hidden">{mission.mode === "forensics" ? "· Forensics" : ""}</span> {sheet ? "▴" : "▾"}
        </button>

        <a
          href="/limitations/"
          className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-[12px] text-slate-300 transition hover:bg-white/10 hover:text-white"
        >
          <span className="max-sm:hidden">Limitations</span>
          <span className="sm:hidden" aria-label="Limitations">ⓘ</span>
        </a>
      </div>

      {sheet && (
        <div className="absolute right-0 top-[58px] z-10 w-[min(420px,calc(100vw-2rem))] rounded-2xl border border-white/10 bg-[#0a1018]/97 p-4 shadow-2xl shadow-black/60 backdrop-blur-md min-[1400px]:hidden">
          <MissionControls mission={mission} onMission={onMission} layout="sheet" />
          <button onClick={() => setSheet(false)} className="mt-3 w-full rounded-lg border border-white/10 py-1.5 text-[12px] text-slate-300 hover:bg-white/10">
            Close
          </button>
        </div>
      )}
    </div>
  );
}

function unitTitle(id: UnitId) {
  const u = RESPONSE.units[id];
  const lim = u.hs_limit_m.value;
  return [
    `${u.label} — all values assumed (config/response_units.json):`,
    `speed ${u.speed_kn.value} kn · range ${u.range_km.value} km · mobilisation ${u.mobilisation_min.value} min`,
    `Hs limit ${lim == null ? "not limiting" : `${lim} m`} · ${u.night_capable.value ? "night-capable" : "daylight only"}`,
  ].join("\n");
}

function MissionControls({ mission, onMission, layout }: { mission: Mission; onMission: (m: Mission) => void; layout: "row" | "sheet" }) {
  const snap = useSnapshot();
  const row = layout === "row";
  const toggleUnit = (u: UnitId) => {
    const has = mission.units.includes(u);
    const next = has ? mission.units.filter((x) => x !== u) : UNIT_IDS.filter((x) => x === u || mission.units.includes(x));
    if (next.length) onMission({ ...mission, units: next });
  };
  const assets = snap.assets.filter((a) => a.parts.length > 0);
  const label = (s: string) => <span className={`text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 ${row ? "sr-only" : "mb-1 block"}`}>{s}</span>;
  const select = "rounded-lg border border-white/10 bg-[#0d1520] px-2 py-1.5 text-[12px] text-slate-100 outline-none focus:border-cyan-300/50";

  return (
    <div className={row ? "flex items-center gap-2" : "grid gap-3"}>
      <label className={row ? "" : "block"}>
        {label("Role")}
        <select
          aria-label="Role"
          value={mission.role}
          onChange={(e) => onMission(withRole(mission, e.target.value as RoleId))}
          className={`${select} ${row ? "w-[172px]" : "w-full"}`}
        >
          {ROLE_IDS.map((r) => (
            <option key={r} value={r}>
              {RESPONSE.roles[r].label}
            </option>
          ))}
        </select>
      </label>

      <div>
        {label("Response unit")}
        <div className="flex items-center gap-1" role="group" aria-label="Response units">
          {UNIT_IDS.map((u) => {
            const on = mission.units.includes(u);
            return (
              <button
                key={u}
                title={unitTitle(u)}
                aria-pressed={on}
                onClick={() => toggleUnit(u)}
                className={`rounded-lg border px-2 py-1.5 text-[12px] font-medium transition ${
                  on ? "border-cyan-300/40 bg-cyan-400/15 text-cyan-100" : "border-white/10 text-slate-500 hover:text-slate-200"
                }`}
              >
                {row ? UNIT_SHORT[u] : RESPONSE.units[u].label}
              </button>
            );
          })}
          <span className="ml-0.5 text-[9.5px] uppercase tracking-wider text-amber-200/70" title="Unit speeds, ranges and sea-state limits are assumptions (config/response_units.json).">
            assumed
          </span>
        </div>
      </div>

      <label className={row ? "" : "block"}>
        {label("Protected asset")}
        <select
          aria-label="Protected asset"
          value={mission.asset}
          onChange={(e) => onMission({ ...mission, asset: e.target.value, seg: null, vessel: null, entry: null })}
          className={`${select} ${row ? "w-[150px]" : "w-full"}`}
        >
          <option value="all">All Baltic</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>

      <div>
        {label("Mode")}
        <div className="flex rounded-lg border border-white/10 p-0.5" role="group" aria-label="Mode">
          {(["triage", "forensics"] as const).map((m) => (
            <button
              key={m}
              aria-pressed={mission.mode === m}
              onClick={() => onMission({ ...mission, mode: m })}
              className={`rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition ${
                mission.mode === m ? (m === "forensics" ? "bg-orange-400/20 text-orange-100" : "bg-cyan-400/20 text-cyan-100") : "text-slate-400 hover:text-white"
              } ${row ? "" : "flex-1"}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
