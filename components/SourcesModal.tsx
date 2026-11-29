"use client";

import { useSnapshot } from "./SnapshotContext";
import { RECONSTRUCTED_DISCLAIMER } from "@/lib/forensics/report";
import { assetOrLineName } from "@/lib/forensics/helpers";
import { fmtDayMonth, fmtUTC } from "@/lib/time";

/**
 * Źródła tras odtworzonych w aplikacji — ta sama treść co docs/benchmarks/SOURCES.md, ale z danych
 * (tracks/benchmarks.json → meta, alerts_deck.json → benchmark_cards[].sources), więc działa offline.
 */
export default function SourcesModal({ onClose, only }: { onClose: () => void; only?: string | null }) {
  const snap = useSnapshot();
  const ids = Object.keys(snap.benchmarkMeta).filter((id) => !only || id === only);
  return (
    <div className="pointer-events-auto fixed inset-0 z-[2000] grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Reconstructed track sources"
        onClick={(e) => e.stopPropagation()}
        className="scroll-thin max-h-[85vh] w-[min(760px,100%)] overflow-y-auto rounded-2xl border border-orange-300/25 bg-[#0a1018] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-200">Reconstructed from public reports</div>
            <h2 className="mt-1 text-[18px] font-semibold text-white">Benchmark track sources</h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg px-2 py-1 text-slate-400 hover:bg-white/10 hover:text-white">
            ✕
          </button>
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-slate-300">{RECONSTRUCTED_DISCLAIMER}</p>
        <p className="mt-1 text-[11px] text-slate-500">Full dossier in the repository: docs/benchmarks/SOURCES.md. Listed below from tracks/benchmarks.json.</p>
        {ids.length === 0 && <p className="mt-4 text-[12px] text-slate-400">tracks/benchmarks.json not loaded.</p>}
        {ids.map((id) => {
          const m = snap.benchmarkMeta[id];
          const card = snap.benchmarks.find((b) => b.benchmark?.windowId === id);
          return (
            <section key={id} className="mt-5 border-t border-white/[0.07] pt-4">
              <h3 className="text-[14px] font-semibold text-white">
                {m.name} <span className="font-mono text-[11px] font-normal text-slate-500">IMO {m.imo ?? "—"} · MMSI {m.mmsi ?? "—"} · {m.flag}</span>
              </h3>
              <div className="mt-2 text-[10.5px] uppercase tracking-wider text-slate-500">Waypoints</div>
              <ol className="mt-1 space-y-2">
                {m.waypoints.map((w, i) => (
                  <li key={i} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[12px]">
                    <div className="font-mono text-slate-200">
                      {fmtDayMonth(Date.parse(w.t))} {fmtUTC(Date.parse(w.t), false)} UTC · {w.lat.toFixed(3)}, {w.lon.toFixed(3)} · ±{Math.round(w.uncertainty_m / 1000)} km
                    </div>
                    <div className="mt-1 leading-snug text-slate-400">{w.note}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3">
                      {(w.sources ?? [w.source]).map((u) => (
                        <a key={u} href={u} target="_blank" rel="noreferrer" className="break-all text-[11px] text-cyan-300/80 underline decoration-dotted hover:text-cyan-200">
                          {u}
                        </a>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-3 text-[10.5px] uppercase tracking-wider text-slate-500">Sourced failure times</div>
              <ul className="mt-1 space-y-1 text-[12px] text-slate-300">
                {m.damaged.map((d, i) => (
                  <li key={i}>
                    {assetOrLineName(snap, d.asset_id ?? d.line_id)}: {fmtDayMonth(Date.parse(d.failure_utc))} {fmtUTC(Date.parse(d.failure_utc), false)} UTC ·{" "}
                    <a href={d.failure_source} target="_blank" rel="noreferrer" className="text-cyan-300/80 underline decoration-dotted">
                      source
                    </a>
                    <span className="block text-[11px] text-slate-500">{d.note}</span>
                  </li>
                ))}
              </ul>
              {(m.todo_verify?.length ?? 0) > 0 && (
                <>
                  <div className="mt-3 text-[10.5px] uppercase tracking-wider text-amber-300/80">Not verified</div>
                  <ul className="mt-1 list-disc pl-4 text-[11.5px] text-slate-400">
                    {m.todo_verify!.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </>
              )}
              {card && card.benchmark && card.benchmark.sources.length > 0 && (
                <>
                  <div className="mt-3 text-[10.5px] uppercase tracking-wider text-slate-500">All sources</div>
                  <ul className="mt-1 space-y-0.5">
                    {card.benchmark.sources.map((u) => (
                      <li key={u}>
                        <a href={u} target="_blank" rel="noreferrer" className="break-all text-[11px] text-cyan-300/80 underline decoration-dotted">
                          {u}
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
