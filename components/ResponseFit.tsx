"use client";

import type { AlertFit } from "@/lib/response/alert";
import type { FitResult } from "@/lib/response/fit";
import { RESPONSE } from "@/lib/response/units";
import { UNIT_SHORT } from "@/lib/labels";
import { f1 } from "@/lib/time";

export const fitColor = (r: FitResult | null) => (!r ? "#64748b" : !r.feasible ? "#ef4444" : r.fit >= 60 ? "#22c55e" : r.fit >= 25 ? "#f59e0b" : "#94a3b8");

const fmtEta = (min: number) => (min < 90 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h ${Math.round(min % 60)} min`);

/** Kompaktowa pigułka obok wyniku w Triage Deck. */
export function FitPill({ fit }: { fit: AlertFit }) {
  const b = fit.best;
  const c = fitColor(b);
  return (
    <span
      title={b ? `Response Fit ${b.fit}/100 · ${b.unitLabel} from ${b.base.name}, ETA ${fmtEta(b.etaMin)}${b.blockers.length ? ` · ${b.blockers.join("; ")}` : ""} (assumed unit parameters; does not change the score)` : "No unit selected"}
      className="grid h-9 w-11 shrink-0 place-items-center rounded-lg border border-dashed font-mono text-[11px] font-semibold leading-none tabular-nums"
      style={{ borderColor: c + "66", color: c }}
    >
      <span>
        {b ? (b.feasible ? b.fit : "✕") : "—"}
        <span className="mt-0.5 block text-[8px] font-medium uppercase tracking-wider opacity-70">fit</span>
      </span>
    </span>
  );
}

/** Pełny widok na karcie: jednostka, baza, ETA, wykonalność z powodem. */
export function FitSection({ fit }: { fit: AlertFit }) {
  const b = fit.best;
  return (
    <div>
      <div className="flex items-end gap-3">
        <div className="font-mono text-[28px] font-semibold leading-none tabular-nums" style={{ color: fitColor(b) }}>
          {b ? b.fit : "—"}
          <span className="text-[13px] text-slate-500">/100</span>
        </div>
        <div className="pb-0.5 text-[11.5px] leading-tight text-slate-400">
          {b ? (
            <>
              best: <span className="text-slate-100">{b.unitLabel}</span> from {b.base.name}
              <span className="block">
                {b.night ? "night" : "daylight"} at alert · Hs {fit.hs == null ? "unknown" : `${f1(fit.hs)} m (${fit.hsBasis}, model)`}
              </span>
            </>
          ) : (
            "Select a response unit in the mission bar."
          )}
        </div>
      </div>
      <ul className="mt-2.5 space-y-1.5">
        {fit.results.map((r) => (
          <li key={r.unitId} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
            <div className="flex items-baseline justify-between gap-2 text-[12px]">
              <span className="font-medium text-slate-200">{UNIT_SHORT[r.unitId]}</span>
              <span className="font-mono tabular-nums text-slate-400">
                ETA {fmtEta(r.etaMin)} · {Math.round(r.distanceKm)} km
              </span>
              <span className="font-mono font-semibold tabular-nums" style={{ color: fitColor(r) }}>
                {r.feasible ? r.fit : "not feasible"}
              </span>
            </div>
            {r.blockers.map((x) => (
              <div key={x} className="mt-0.5 text-[11px] text-red-300/90">✕ {x}</div>
            ))}
            {r.caveats.map((x) => (
              <div key={x} className="mt-0.5 text-[10.5px] text-slate-500">· {x}</div>
            ))}
          </li>
        ))}
      </ul>
      <div className="mt-1.5 text-[9.5px] leading-snug tracking-wide text-slate-600">
        Fit = time factor × feasibility. Unit speeds, ranges, sea-state limits and bases are <span className="text-amber-200/70">assumed</span> (config/response_units.json v{RESPONSE.version}); great-circle distance, land ignored. Operational only: does not change the Cable Risk Score.
      </div>
    </div>
  );
}
