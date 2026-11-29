"use client";

import { fmtDayMonth, fmtUTC } from "@/lib/time";
import type { Mission } from "@/lib/mission";
import { WORKSPACES } from "@/lib/workspace";
import { useSnapshot, useWorkspace } from "./SnapshotContext";

interface Props {
  mission: Mission;
  onMission: (m: Mission) => void;
  /** Na ekranie jest trasa odtworzona (replay benchmarku) → odznaka RECONSTRUCTED. */
  reconstructed: boolean;
  onSources: () => void;
}

/** Nagłówek: snapshot (nigdy „live”), wersja configu i commit, odznaki pochodzenia danych, tryb Triage / Forensics. */
export default function Header({ mission, onMission, reconstructed, onSources }: Props) {
  const snap = useSnapshot();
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

        <WorkspacePicker />

        <ModeToggle mission={mission} onMission={onMission} />

        <a
          href="/limitations/"
          className="shrink-0 rounded-lg border border-white/10 px-2.5 py-1.5 text-[12px] text-slate-300 transition hover:bg-white/10 hover:text-white"
        >
          <span className="max-sm:hidden">Limitations</span>
          <span className="sm:hidden" aria-label="Limitations">ⓘ</span>
        </a>
      </div>
    </div>
  );
}

/** Przestrzeń robocza klienta (config/workspaces.json, ?ws=…): zawęża obiekty, statki i alerty. Tylko UI, bez logowania. */
function WorkspacePicker() {
  const { ws, setWs } = useWorkspace();
  return (
    <label className="flex min-w-0 shrink items-center gap-1.5 max-md:hidden" title="Example client workspaces: UI-only scoping, no login. In deployment each client runs its own build.">
      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Workspace</span>
      <select
        aria-label="Workspace"
        value={ws.id}
        onChange={(e) => setWs(e.target.value)}
        className="min-w-0 max-w-[240px] truncate rounded-md border border-violet-300/25 bg-[#0d1520] px-1.5 py-1 text-[12px] font-medium text-violet-100 outline-none focus:border-violet-300/60"
      >
        {WORKSPACES.map((w) => (
          <option key={w.id} value={w.id}>{w.label}</option>
        ))}
      </select>
    </label>
  );
}

/** Tryb pracy. Chroniony obiekt wybiera się w nagłówku listy Triage albo w panelu Forensics. */
function ModeToggle({ mission, onMission }: { mission: Mission; onMission: (m: Mission) => void }) {
  return (
    <div className="flex shrink-0 rounded-lg border border-white/10 p-0.5" role="group" aria-label="Mode">
      {(["triage", "forensics"] as const).map((m) => (
        <button
          key={m}
          aria-pressed={mission.mode === m}
          onClick={() => onMission({ ...mission, mode: m })}
          className={`rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition ${
            mission.mode === m ? (m === "forensics" ? "bg-orange-400/20 text-orange-100" : "bg-cyan-400/20 text-cyan-100") : "text-slate-400 hover:text-white"
          }`}
        >
          {m}
        </button>
      ))}
    </div>
  );
}
