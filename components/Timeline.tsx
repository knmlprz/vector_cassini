"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { fmtDateUTC, fmtDur, fmtUTC } from "@/lib/time";

export interface TimeMarker {
  t: number;
  t2?: number;
  kind: "incident-high" | "incident-medium" | "incident-low" | "sar" | "event" | "flag" | "failure";
  label: string;
  /** Krótki podpis widoczny nad osią (flag, failure); pełny opis w title. */
  caption?: string;
}

interface Props {
  /** Widok zatrzymany w chwili snapshotu (koniec osi). Odtwarzanie startuje wtedy od początku okna. */
  pinned: boolean;
  playing: boolean;
  speed: number;
  speeds: number[];
  t: number;
  start: number;
  end: number;
  markers: TimeMarker[];
  left: ReactNode;
  onPlay: () => void;
  onSeek: (t: number) => void;
  onSpeed: (s: number) => void;
  accent?: "cyan" | "red";
  /** Krótki opis snapshotu pod zegarem; widoczny tylko na węższych ekranach (szersze mają pasek u góry). */
  snapshotLabel?: string;
  hideBehind?: boolean;
}

const MARK_COLOR: Record<TimeMarker["kind"], string> = {
  "incident-high": "#ef4444",
  "incident-medium": "#f59e0b",
  "incident-low": "#94a3b8",
  sar: "#22d3ee",
  event: "#e2e8f0",
  flag: "#f97316",
  failure: "#ef4444",
};

export default function Timeline(p: Props) {
  const barRef = useRef<HTMLDivElement>(null);
  const span = Math.max(1, p.end - p.start);
  const pct = (t: number) => Math.max(0, Math.min(100, ((t - p.start) / span) * 100));
  const seekFromEvent = (clientX: number) => {
    const r = barRef.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    p.onSeek(p.start + f * span);
  };

  // Szerokość paska mierzona na żywo, żeby etykiety podziałki na siebie nie nachodziły.
  const [barWidth, setBarWidth] = useState(0);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // podziałka: najmniejszy krok, przy którym etykieta „HH:MM” (~30 px) ma ≥ 48 px miejsca
  const MIN_TICK_PX = 48;
  const TICK_STEPS_MIN = [15, 30, 60, 120, 180, 360, 720];
  const maxTicks = barWidth > 0 ? Math.max(1, Math.floor(barWidth / MIN_TICK_PX)) : 8;
  const tickStep =
    (TICK_STEPS_MIN.find((m) => span / (m * 60_000) <= maxTicks) ?? TICK_STEPS_MIN[TICK_STEPS_MIN.length - 1]) * 60_000;
  const ticks: number[] = [];
  for (let t = Math.ceil(p.start / tickStep) * tickStep; t <= p.end; t += tickStep) ticks.push(t);

  const behind = p.end - p.t;

  return (
    <div className="pointer-events-auto flex items-stretch gap-3 rounded-2xl border border-white/10 bg-[#0a1018]/90 px-3 py-2.5 shadow-2xl shadow-black/50 backdrop-blur-md sm:gap-4 sm:px-4">
      <div className="flex shrink-0 items-center gap-2">{p.left}</div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          onClick={p.onPlay}
          aria-label={p.playing ? "Pause" : "Play"}
          className={`grid h-10 w-10 place-items-center rounded-full border transition ${
            p.accent === "red"
              ? "border-red-400/40 bg-red-500/15 text-red-200 hover:bg-red-500/25"
              : "border-cyan-300/30 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20"
          }`}
        >
          {p.playing && !p.pinned ? (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="3.5" height="12" rx="1" /><rect x="8.5" y="1" width="3.5" height="12" rx="1" /></svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.5v11l9.5-5.5z" /></svg>
          )}
        </button>
        <div className="hidden flex-col md:flex" title={p.pinned ? "Speed applies to replay. Pick a replay range (1 h / 3 h / 5 h) or press play." : undefined}>
          <span className="text-[11px] uppercase tracking-wider text-slate-400">
            Speed{p.pinned && <span className="ml-1 normal-case tracking-normal text-slate-400">· in replay</span>}
          </span>
          <div className="flex gap-0.5">
            {p.speeds.map((s) => (
              <button
                key={s}
                disabled={p.pinned}
                onClick={() => p.onSpeed(s)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11.5px] transition disabled:cursor-not-allowed disabled:text-slate-500 ${
                  Math.abs(s - p.speed) < 0.01
                    ? p.pinned
                      ? "ring-1 ring-inset ring-white/20"
                      : "bg-white/15 text-white"
                    : "text-slate-300 hover:bg-white/5 hover:text-white"
                }`}
              >
                ×{s >= 10 || Number.isInteger(s) ? Math.round(s) : s.toFixed(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* oś czasu */}
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div
          ref={barRef}
          className="group relative h-9 cursor-pointer touch-none select-none"
          onPointerDown={(e) => {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            seekFromEvent(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) seekFromEvent(e.clientX);
          }}
        >
          {/* tło */}
          <div className="absolute inset-x-0 top-[14px] h-[6px] rounded-full bg-white/[0.07]" />
          {/* postęp */}
          <div
            className={`absolute left-0 top-[14px] h-[6px] rounded-full ${p.accent === "red" ? "bg-red-400/40" : "bg-cyan-300/35"}`}
            style={{ width: `${pct(p.t)}%` }}
          />
          {/* markery */}
          {p.markers.map((m, i) =>
            m.t2 != null ? (
              <div
                key={i}
                title={m.label}
                className="absolute top-[12px] h-[10px] rounded-sm opacity-80"
                style={{ left: `${pct(m.t)}%`, width: `${Math.max(0.4, pct(m.t2) - pct(m.t))}%`, background: MARK_COLOR[m.kind] + "66", border: `1px solid ${MARK_COLOR[m.kind]}` }}
              />
            ) : (
              <div
                key={i}
                title={m.label}
                className={`absolute top-[7px] h-[20px] -translate-x-1/2 rounded ${m.kind === "flag" || m.kind === "failure" ? "z-10 w-[3px]" : "w-[2px]"}`}
                style={{ left: `${pct(m.t)}%`, background: MARK_COLOR[m.kind], boxShadow: `0 0 6px ${MARK_COLOR[m.kind]}` }}
              >
                {m.kind === "sar" && (
                  <span className="absolute -top-[9px] left-1/2 -translate-x-1/2 font-mono text-[9px] font-semibold text-cyan-300">S1</span>
                )}
                {m.caption && (
                  <span
                    className={`pointer-events-none absolute whitespace-nowrap rounded px-1 font-mono text-[9px] font-semibold leading-[13px] ${
                      m.kind === "flag" ? "-top-[15px] bg-orange-500/90 text-white" : "top-[21px] bg-red-500/85 text-white"
                    } ${pct(m.t) > 70 ? "right-0" : "left-0"}`}
                  >
                    {m.kind === "flag" ? "▼" : "✕"}
                    {barWidth >= 520 ? ` ${m.caption}` : ""}
                  </span>
                )}
              </div>
            ),
          )}
          {/* podziałka */}
          {ticks.map((t) => (
            <div key={t} className="absolute top-[23px] -translate-x-1/2 font-mono text-[11px] text-slate-300" style={{ left: `${pct(t)}%` }}>
              {fmtUTC(t, false)}
            </div>
          ))}
          {/* kursor */}
          <div className="absolute top-[3px] h-[28px] w-0 -translate-x-1/2" style={{ left: `${pct(p.t)}%` }}>
            <div className={`absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 rounded ${p.pinned ? "bg-cyan-300" : "bg-white"}`} />
            <div className={`absolute left-1/2 top-[11px] h-3 w-3 -translate-x-1/2 rounded-full border-2 ${p.pinned ? "border-cyan-200 bg-cyan-400" : "border-white bg-slate-900"}`} />
          </div>
        </div>
      </div>

      {/* zegar */}
      <div className="hidden shrink-0 flex-col items-end justify-center sm:flex">
        <div className="font-mono text-lg leading-none tabular-nums text-white">{fmtUTC(p.t)}</div>
        <div className="mt-1 font-mono text-[11px] text-slate-400">
          {fmtDateUTC(p.t)} UTC
          {!p.pinned && !p.hideBehind && behind > 30_000 && <span className="ml-1.5 text-amber-300/80">−{fmtDur(behind)}</span>}
        </div>
        {p.snapshotLabel && (
          <div className="mt-0.5 hidden font-mono text-[11px] text-cyan-300 max-[1100px]:block">SNAPSHOT {p.snapshotLabel}</div>
        )}
      </div>
    </div>
  );
}
