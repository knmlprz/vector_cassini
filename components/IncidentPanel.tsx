"use client";

import { useMemo } from "react";
import {
  SAR_AUDIT_WINDOW_H, groupPasses, orbitLabel, passesInWindows, satShort, seaStateSummary, windowFrom, windowLabel,
  windowsForIncident, type SeaStateSummary,
} from "@/lib/data/context";
import { EVIDENCE_HINT, EVIDENCE_LABEL, INCIDENT_LABEL, SEVERITY_COLOR } from "@/lib/labels";
import { H, f1, fmtDateUTC, fmtDayMonth, fmtDur, fmtUTC } from "@/lib/time";
import type { Incident } from "@/lib/types";
import { useSnapshot } from "./SnapshotContext";

interface Props {
  inc: Incident;
  t: number;
  onClose: () => void;
  onSeek: (t: number) => void;
}

const EV_COLOR = { speed: "#e2e8f0", cable: "#ef4444", sar: "#22d3ee", ais: "#fbbf24", info: "#94a3b8" } as const;

export default function IncidentPanel({ inc, t, onClose, onSeek }: Props) {
  const snap = useSnapshot();
  const { shipById, assetById } = snap;
  const ship = shipById[inc.shipId];
  const tr = inc.track;
  const t0 = tr[0].t;
  const t1 = tr[tr.length - 1].t;
  const cur = tr.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b), tr[0]);
  const ctx = useMemo(() => {
    const all = snap.sarCatalog?.windows ?? snap.seaState?.windows.map(windowFrom) ?? [];
    const windows = windowsForIncident(all, inc);
    const ids = windows.map((w) => w.id);
    const passes = snap.sarCatalog ? groupPasses(passesInWindows(snap.sarCatalog, ids)) : null;
    const sea = snap.seaState
      ? ids.map((id) => ({ during: seaStateSummary(snap.seaState!, id, inc.start, inc.end), whole: seaStateSummary(snap.seaState!, id) }))
      : null;
    return { windows, passes, sea };
  }, [snap, inc]);
  const audit = SAR_AUDIT_WINDOW_H * H;

  return (
    <aside className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-2xl border border-red-400/20 bg-[#0a1018]/92 shadow-2xl shadow-black/60 backdrop-blur-md">
      <header className="relative border-b border-white/[0.07] px-5 pb-4 pt-4">
        <button
          onClick={onClose}
          aria-label="Close preview"
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.8"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-red-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
          Incident preview · {INCIDENT_LABEL[inc.type]}
        </div>
        <h2 className="mt-1.5 pr-8 text-[19px] font-semibold leading-snug tracking-tight text-white">{inc.title}</h2>
        <div className="mt-1 text-[12.5px] text-slate-400">
          <span className="font-medium text-slate-200">{ship.name}</span> · {fmtDateUTC(inc.start)} · {fmtUTC(inc.start, false)}–{fmtUTC(inc.end, false)} UTC
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {inc.assetIds.map((id) => (
            <span key={id} className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-200">
              {assetById[id]?.name ?? id}
            </span>
          ))}
          <span
            className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
            style={{ borderColor: SEVERITY_COLOR[inc.severity] + "55", color: SEVERITY_COLOR[inc.severity], background: SEVERITY_COLOR[inc.severity] + "1a" }}
          >
            {EVIDENCE_LABEL[inc.evidence]}
          </span>
          {inc.trackReconstructed && (
            <span className="rounded-full border border-amber-300/30 bg-amber-300/10 px-2 py-0.5 text-[11px] text-amber-200">track reconstructed from reports</span>
          )}
        </div>
      </header>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {/* wykres prędkości */}
        <div className="mt-4 flex items-baseline justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Speed over ground (SOG)</h3>
          <span className="font-mono text-[13px] tabular-nums text-white">
            {f1(cur.sog)} kn <span className="text-slate-500">· {fmtUTC(t)}</span>
          </span>
        </div>
        <SpeedChart inc={inc} t={t} t0={t0} t1={t1} onSeek={onSeek} />
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
          <Legend color="#ef4444" label="incident window" box />
          <Legend color="#fbbf24" label="reconstruction (no AIS)" dash />
          {inc.type === "AIS_SPOOF" && <Legend color="#a855f7" label="AIS-reported position" dash />}
          <Legend color="#22d3ee" label="Sentinel-1 pass" />
        </div>

        <p className="mt-4 text-[13px] leading-relaxed text-slate-300">{inc.summary}</p>

        {/* metryki */}
        <dl className="mt-4 grid grid-cols-2 gap-2">
          {inc.metrics.map(([k, v]) => (
            <div key={k} className="rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2">
              <dt className="text-[10.5px] leading-tight text-slate-500">{k}</dt>
              <dd className="mt-0.5 text-[13px] font-medium text-slate-100">{v}</dd>
            </div>
          ))}
        </dl>

        {/* kontekst okna z config/windows.json */}
        <h3 className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Context window</h3>
        {ctx.windows.length === 0 ? (
          <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[12px] text-slate-400">
            No config/windows.json window covers this incident. SAR passes: — · Sea state: —
          </div>
        ) : (
          <div className="space-y-3">
            <div className="text-[12.5px] text-slate-200">
              {ctx.windows.map((w) => windowLabel(w)).join(" · ")}
              <span className="block font-mono text-[10.5px] text-slate-500">
                {ctx.windows.map((w) => `${fmtDayMonth(w.start)} ${fmtUTC(w.start, false)} – ${fmtDayMonth(w.end)} ${fmtUTC(w.end, false)} UTC`).join(" · ")}
              </span>
            </div>

            <div>
              <div className="mb-1 text-[10.5px] uppercase tracking-wider text-slate-500">Sentinel-1 passes in window</div>
              {!ctx.passes ? (
                <div className="text-[12px] text-slate-500">— (sar_passes.json not loaded)</div>
              ) : ctx.passes.length === 0 ? (
                <div className="text-[12px] text-slate-400">No SAR pass in window</div>
              ) : (
                <ul className="space-y-0.5">
                  {ctx.passes.map((g) => {
                    const near = g.t >= inc.start - audit && g.t <= inc.end + audit;
                    const seekable = g.t >= t0 && g.t <= t1;
                    const dt = g.t - inc.start;
                    return (
                      <li key={g.key}>
                        <button
                          disabled={!seekable}
                          onClick={() => onSeek(g.t)}
                          title={g.scenes.map((sc) => sc.name).join("\n")}
                          className={`flex w-full items-baseline justify-between gap-2 rounded-md px-1.5 py-1 text-left font-mono text-[11.5px] tabular-nums ${
                            near ? "bg-cyan-400/10 text-cyan-100" : "text-slate-300"
                          } ${seekable ? "hover:bg-white/[0.06]" : "cursor-default"}`}
                        >
                          <span>
                            {satShort(g.sat)} · {fmtDayMonth(g.t)} {fmtUTC(g.t, false)} UTC · {orbitLabel(g.orbit)}
                            {g.scenes.length > 1 && <span className="text-slate-500"> · {g.scenes.length} scenes</span>}
                          </span>
                          <span className="shrink-0 text-[10.5px] text-slate-500">
                            {dt < 0 ? "−" : "+"}
                            {fmtDur(Math.abs(dt))} vs start
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-1 text-[9.5px] tracking-wide text-slate-600">
                Copernicus Sentinel-1 · CDSE catalogue · highlighted: within ±{SAR_AUDIT_WINDOW_H} h of the incident
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10.5px] uppercase tracking-wider text-slate-500">Sea state (window area)</div>
              {!ctx.sea ? (
                <div className="text-[12px] text-slate-500">— (sea_state.json not loaded)</div>
              ) : (
                ctx.sea.map(({ during, whole }, i) => (
                  <dl key={i} className="grid grid-cols-2 gap-2">
                    <SeaBox title="During incident" s={during} />
                    <SeaBox title="Whole window" s={whole} />
                  </dl>
                ))
              )}
              <div className="mt-1 text-[9.5px] tracking-wide text-slate-600">
                Copernicus Marine · {ctx.sea?.[0]?.whole?.dataset ?? "—"} · model data for the area, not a measurement at the vessel · wind: —
              </div>
            </div>
          </div>
        )}

        {/* oś zdarzeń */}
        <h3 className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Timeline</h3>
        <ol className="relative space-y-0.5 border-l border-white/10 pl-4">
          {inc.events.map((ev, i) => {
            const past = t >= ev.t;
            return (
              <li key={i}>
                <button
                  onClick={() => onSeek(ev.t - 2 * 60_000)}
                  className={`group relative -ml-1 w-full rounded-lg px-1 py-1.5 text-left transition hover:bg-white/[0.04] ${past ? "" : "opacity-45"}`}
                >
                  <span
                    className="absolute -left-[17.5px] top-[11px] h-2.5 w-2.5 rounded-full border-2 border-[#0a1018]"
                    style={{ background: past ? EV_COLOR[ev.kind] : "#334155" }}
                  />
                  <span className="font-mono text-[11px] text-slate-500">{fmtUTC(ev.t, false)}</span>
                  <span className="ml-2 text-[12.5px] leading-snug text-slate-200">{ev.text}</span>
                </button>
              </li>
            );
          })}
        </ol>

        <div className="mt-4 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11.5px] leading-snug text-slate-500">
          {EVIDENCE_HINT[inc.evidence]} The system does not decide guilt; it points to who should be checked. Status: <span className="text-slate-300">{inc.status}</span>
        </div>
      </div>
    </aside>
  );
}

function SeaBox({ title, s }: { title: string; s: SeaStateSummary | null }) {
  const v = (x: number | null | undefined) => (x == null ? "—" : `${f1(x)} m`);
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2">
      <dt className="text-[10.5px] leading-tight text-slate-500">{title}{s ? ` · ${s.hours} h` : ""}</dt>
      <dd className="mt-0.5 font-mono text-[12px] tabular-nums text-slate-100">
        Hs mean {v(s?.hsMeanAvg)} · p90 max {v(s?.hsP90Max)}
        <span className={`block text-[10.5px] ${s && s.hoursAbove > 0 ? "text-amber-200" : "text-slate-500"}`}>
          {s ? `${s.hoursAbove} h with p90 > ${s.threshold} m` : "—"}
        </span>
      </dd>
    </div>
  );
}

function Legend({ color, label, dash, box }: { color: string; label: string; dash?: boolean; box?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {box ? (
        <span className="h-2 w-3 rounded-sm" style={{ background: color + "33", border: `1px solid ${color}88` }} />
      ) : (
        <span className="h-0 w-3" style={{ borderTop: `2px ${dash ? "dashed" : "solid"} ${color}` }} />
      )}
      {label}
    </span>
  );
}

function SpeedChart({ inc, t, t0, t1, onSeek }: { inc: Incident; t: number; t0: number; t1: number; onSeek: (t: number) => void }) {
  const W = 340;
  const H = 96;
  const pad = { l: 26, r: 6, t: 8, b: 16 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const tr = inc.track;
  const max = Math.ceil(Math.max(...tr.map((p) => p.sog), 4) * 1.15);
  const x = (tt: number) => pad.l + ((tt - t0) / (t1 - t0)) * iw;
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const step = Math.max(1, Math.floor(tr.length / 200));
  const pts = tr.filter((_, i) => i % step === 0);
  const path = (filter: (p: (typeof tr)[number]) => boolean) => {
    let d = "";
    let pen = false;
    for (const p of pts) {
      if (filter(p)) {
        d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.sog).toFixed(1)}`;
        pen = true;
      } else pen = false;
    }
    return d;
  };
  const gaps: [number, number][] = [];
  let g0: number | null = null;
  for (const p of tr) {
    if (p.ais === "off" && g0 == null) g0 = p.t;
    if (p.ais === "on" && g0 != null) {
      gaps.push([g0, p.t]);
      g0 = null;
    }
  }
  if (g0 != null) gaps.push([g0, t1]);
  const ticks = [t0, (t0 + t1) / 2, t1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-2 w-full cursor-crosshair select-none"
      onPointerDown={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const fx = ((e.clientX - r.left) / r.width) * W;
        onSeek(t0 + Math.max(0, Math.min(1, (fx - pad.l) / iw)) * (t1 - t0));
      }}
    >
      <rect x={x(inc.start)} y={pad.t} width={Math.max(1, x(inc.end) - x(inc.start))} height={ih} fill="#ef4444" opacity="0.1" />
      {gaps.map(([a, b], i) => (
        <rect key={i} x={x(a)} y={pad.t} width={x(b) - x(a)} height={ih} fill="url(#hatch)" opacity="0.5" />
      ))}
      <defs>
        <pattern id="hatch" width="5" height="5" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
          <line x1="0" y1="0" x2="0" y2="5" stroke="#fbbf24" strokeWidth="1" opacity="0.5" />
        </pattern>
      </defs>
      {[0, max / 2, max].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#ffffff" opacity="0.06" />
          <text x={pad.l - 5} y={y(v) + 3} textAnchor="end" fontSize="8.5" fill="#64748b" fontFamily="var(--font-mono)">
            {Math.round(v)}
          </text>
        </g>
      ))}
      <path d={path((p) => p.ais === "on")} fill="none" stroke="#e2e8f0" strokeWidth="1.6" />
      <path d={path((p) => p.ais === "off")} fill="none" stroke="#fbbf24" strokeWidth="1.6" strokeDasharray="3 3" />
      {inc.sar.map((s, i) => (
        <line key={i} x1={x(s.t)} x2={x(s.t)} y1={pad.t} y2={pad.t + ih} stroke="#22d3ee" strokeWidth="1.5" />
      ))}
      {ticks.map((tt, i) => (
        <text key={i} x={x(tt)} y={H - 3} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fontSize="8.5" fill="#64748b" fontFamily="var(--font-mono)">
          {fmtUTC(tt, false)}
        </text>
      ))}
      <line x1={x(t)} x2={x(t)} y1={pad.t - 4} y2={pad.t + ih} stroke="#ffffff" strokeWidth="1.5" />
      <circle cx={x(t)} cy={pad.t - 4} r="3" fill="#fff" />
      <title>{`Incident window ${fmtDur(inc.end - inc.start)}`}</title>
    </svg>
  );
}
