"use client";

import { useEffect, useMemo, useState } from "react";
import { lineLengthKm, type Segment } from "@/lib/forensics/crossings";
import {
  DEMO_PRESET_ID, DEMO_PRESET_LABEL, assetOrLineName, failureName, failureOnAsset, relTime, rowKey, windowPresets,
} from "@/lib/forensics/helpers";
import { firstAlertEpisode, type ForensicsRow } from "@/lib/forensics/rank";
import {
  DENSITY_LABEL, EVIDENCE_TIER_COLOR, EVIDENCE_TIER_LABEL, OPTICAL_CAVEAT, OPTICAL_SECTION_LABEL, OPTICAL_STATUS_LABEL, riskLevel,
} from "@/lib/labels";
import type { OpticalContext } from "@/lib/types";
import type { Mission } from "@/lib/mission";
import { f1, f2, fmtDateUTC, fmtDayMonth, fmtUTC } from "@/lib/time";
import { trackState } from "@/lib/track";
import { FLAGS } from "@/lib/flags";
import { useSnapshot } from "./SnapshotContext";

interface Props {
  mission: Mission;
  onMission: (m: Mission) => void;
  rows: ForensicsRow[];
  from: number;
  to: number;
  bufferKm: number;
  /** Wybór odcinka dwoma kliknięciami na mapie. */
  picking: boolean;
  pickFirst: boolean;
  onPicking: (on: boolean) => void;
  selectedKey: string | null;
  onSelectRow: (r: ForensicsRow) => void;
  onPreset: (id: string) => void;
  onExport: (kind: "json" | "html") => void;
  onSources: () => void;
  /** Chwila odtwarzania (ms) albo null, gdy nic nie jest odtwarzane. */
  replayT: number | null;
}

/** Pole tekstowe w UTC „YYYY-MM-DD HH:MM” (datetime-local pokazałby czas w formacie i strefie przeglądarki). */
const isoInput = (t: number) => new Date(t).toISOString().slice(0, 16).replace("T", " ");
const fromInput = (v: string) => {
  const m = v.trim().match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)$/);
  const t = m ? Date.parse(`${m[1]}T${m[2]}:00Z`) : NaN;
  return Number.isFinite(t) ? t : null;
};
const when = (t: number) => `${fmtDayMonth(t)} ${fmtUTC(t, false)}`;

export default function ForensicsPanel(p: Props) {
  const snap = useSnapshot();
  const { mission: m } = p;
  const asset = m.asset === "all" ? null : snap.assetById[m.asset] ?? null;
  const presets = useMemo(() => windowPresets(snap), [snap]);
  const demo = presets.find((x) => x.id === DEMO_PRESET_ID);
  const demoOk = !!demo?.assetId && !!demo.vesselId;
  const seg: Segment = m.seg ?? { part: null, fromKm: 0, toKm: 0 };
  const partLen = asset && seg.part != null ? lineLengthKm(asset.parts[seg.part] ?? []) : 0;
  const sel = p.rows.find((r) => rowKey(r) === p.selectedKey) ?? null;
  const th = snap.config.thresholds;
  const anyRecon = p.rows.some((r) => r.reconstructed);
  const fails = snap.failures.filter((f) => f.t >= p.from && f.t <= p.to);

  const setSeg = (s: Segment | null) => p.onMission({ ...m, seg: s, vessel: null, entry: null, preset: null });
  const setWin = (from: number | null, to: number | null) =>
    p.onMission({ ...m, from: from ?? m.from, to: to ?? m.to, vessel: null, entry: null, preset: null });

  return (
    <aside className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-2xl border border-orange-300/20 bg-[#0a1018]/94 shadow-2xl shadow-black/60 backdrop-blur-md">
      <header className="border-b border-white/[0.07] px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-200">Cable Cut Forensics</div>
          <span className="font-mono text-[10px] text-slate-500">buffer {f1(p.bufferKm)} km · config {snap.config.version}</span>
        </div>
        <button
          onClick={() => demoOk && p.onPreset(DEMO_PRESET_ID)}
          disabled={!demoOk}
          title={demoOk ? "Estlink 2, the eagle_s window from config/windows.json, Eagle S reconstructed track" : "Eagle S benchmark data not loaded (tracks/benchmarks.json, benchmark_cards)"}
          className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl border border-orange-300/40 bg-orange-500/20 px-3 py-2.5 text-[13.5px] font-semibold text-orange-50 transition hover:bg-orange-500/30 disabled:opacity-40"
        >
          <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.5v11l9.5-5.5z" /></svg>
          {DEMO_PRESET_LABEL}
        </button>
      </header>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {/* 1. obiekt */}
        <Step n={1} title="Cable or pipeline">
          <select
            aria-label="Asset"
            value={m.asset}
            onChange={(e) => p.onMission({ ...m, asset: e.target.value, seg: null, vessel: null, entry: null, preset: null })}
            className="w-full rounded-lg border border-white/10 bg-[#0d1520] px-2 py-1.5 text-[12.5px] text-slate-100"
          >
            <option value="all">— pick on the map or here —</option>
            {snap.assets.filter((a) => a.parts.length).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {Math.round(a.lengthKm)} km
              </option>
            ))}
          </select>
          {asset && (
            <div className="mt-1 text-[10.5px] text-slate-500">
              Route: {asset.sources.join(" · ")} · {asset.quality.join(", ")}
            </div>
          )}
        </Step>

        {/* 2. odcinek */}
        <Step n={2} title="Segment">
          {!asset ? (
            <div className="text-[12px] text-slate-500">Pick an asset first.</div>
          ) : (
            <>
              <select
                aria-label="Route part"
                value={seg.part == null ? "all" : String(seg.part)}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "all") return setSeg(null);
                  const part = +v;
                  setSeg({ part, fromKm: 0, toKm: lineLengthKm(asset.parts[part]) });
                }}
                className="w-full rounded-lg border border-white/10 bg-[#0d1520] px-2 py-1.5 text-[12.5px] text-slate-100"
              >
                <option value="all">Whole asset ({asset.parts.length} route part{asset.parts.length > 1 ? "s" : ""})</option>
                {asset.parts.map((l, i) => (
                  <option key={i} value={i}>
                    Route part {i + 1} · {f1(lineLengthKm(l))} km
                  </option>
                ))}
              </select>
              {seg.part != null && (
                <div className="mt-2 space-y-1.5">
                  {(["fromKm", "toKm"] as const).map((k) => (
                    <label key={k} className="flex items-center gap-2 text-[11px] text-slate-400">
                      <span className="w-9">{k === "fromKm" ? "from" : "to"}</span>
                      <input
                        type="range"
                        min={0}
                        max={Math.ceil(partLen)}
                        step={0.5}
                        value={seg[k]}
                        onChange={(e) => {
                          const v = +e.target.value;
                          const next = { ...seg, [k]: v };
                          if (next.fromKm > next.toKm) return;
                          setSeg(next);
                        }}
                        className="flex-1 accent-orange-400"
                      />
                      <span className="w-16 text-right font-mono tabular-nums text-slate-200">{f1(seg[k])} km</span>
                    </label>
                  ))}
                </div>
              )}
              <button
                onClick={() => p.onPicking(!p.picking)}
                className={`mt-2 w-full rounded-lg border px-2 py-1.5 text-[12px] transition ${
                  p.picking ? "border-orange-300/50 bg-orange-400/20 text-orange-100" : "border-white/10 text-slate-300 hover:bg-white/10"
                }`}
              >
                {p.picking ? (p.pickFirst ? "Click the segment end on the cable…" : "Click the segment start on the cable…") : "Pick segment on map (two clicks)"}
              </button>
            </>
          )}
        </Step>

        {/* 3. okno awarii */}
        <Step n={3} title="Failure window (UTC)">
          <div className="grid grid-cols-2 gap-2">
            {([["start", p.from, (t: number) => setWin(t, null)], ["end", p.to, (t: number) => setWin(null, t)]] as const).map(([lbl, v, set]) => (
              <label key={lbl} className="text-[10px] uppercase tracking-wider text-slate-500">
                {lbl}
                <DateField value={v} onCommit={set} />
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {presets.map((x) => (
              <button
                key={x.id}
                onClick={() => p.onPreset(x.id)}
                title={`${fmtDateUTC(x.from)} – ${fmtDateUTC(x.to)} · config/windows.json`}
                className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                  m.preset === x.id ? "border-orange-300/50 bg-orange-400/20 text-orange-100" : "border-white/10 text-slate-400 hover:text-white"
                }`}
              >
                {x.label.split(" / ")[0]}
              </button>
            ))}
            <button
              onClick={() => p.onMission({ ...m, from: snap.windowStart, to: snap.t, preset: null, vessel: null, entry: null })}
              className="rounded-md border border-white/10 px-2 py-0.5 text-[11px] text-slate-400 hover:text-white"
            >
              Snapshot window
            </button>
          </div>
          {fails.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-[11px]">
              {fails.map((f, i) => (
                <li key={i} className={asset && failureOnAsset(f, asset) ? "text-red-200" : "text-slate-500"}>
                  ✕ {failureName(snap, f)} failure {when(f.t)} UTC ·{" "}
                  <a href={f.source} target="_blank" rel="noreferrer" className="underline decoration-dotted hover:text-white">
                    source
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Step>

        {/* wyniki */}
        <div className="mt-4 flex items-baseline justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Vessels crossing the segment</h3>
          <span className="font-mono text-[11px] text-slate-400">{asset ? p.rows.length : "—"}</span>
        </div>
        {anyRecon && (
          <button
            onClick={p.onSources}
            className="mt-1.5 w-full rounded-md border border-orange-300/40 bg-orange-400/10 px-2 py-1 text-left text-[10.5px] font-semibold uppercase tracking-wider text-orange-200 hover:bg-orange-400/20"
          >
            Reconstructed from public reports · view sources →
          </button>
        )}
        {!asset ? (
          <p className="mt-2 text-[12px] text-slate-500">Pick a cable to list the vessels that entered its buffer in the window.</p>
        ) : p.rows.length === 0 ? (
          <p className="mt-2 text-[12px] text-slate-400">
            No track enters the {f1(p.bufferKm)} km buffer in this window. Forensics works only where AIS history (snapshot) or a reconstructed benchmark track exists.
          </p>
        ) : (
          <div className="scroll-thin mt-2 overflow-x-auto rounded-lg border border-white/[0.07]">
            <table className="w-full min-w-[720px] text-left text-[11.5px]">
              <thead className="bg-white/[0.04] text-[9.5px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-2 py-1.5">#</th>
                  <th className="px-2 py-1.5">Vessel</th>
                  <th className="px-2 py-1.5">Flag / type</th>
                  <th className="px-2 py-1.5">Entry – exit UTC</th>
                  <th className="px-2 py-1.5 text-right" title="Pipeline feature value (top-scored episode only)">Slow km</th>
                  <th className="px-2 py-1.5 text-right" title="Distance travelled inside the buffer (geometry)">In buffer</th>
                  <th className="px-2 py-1.5 text-right">Score</th>
                  <th className="px-2 py-1.5">Evidence</th>
                  <th className="px-2 py-1.5">Data</th>
                </tr>
              </thead>
              <tbody>
                {p.rows.map((r, i) => {
                  const k = rowKey(r);
                  const lvl = r.episode ? riskLevel(r.episode.score, th) : null;
                  return (
                    <tr
                      key={k}
                      onClick={() => p.onSelectRow(r)}
                      className={`cursor-pointer border-t border-white/[0.05] transition ${k === p.selectedKey ? "bg-orange-400/15" : "hover:bg-white/[0.04]"}`}
                    >
                      <td className="px-2 py-1.5 font-mono text-slate-500">{i + 1}</td>
                      <td className="px-2 py-1.5 font-medium text-slate-100">{r.vessel.name}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-slate-400">
                        {FLAGS[r.vessel.flag]?.name ?? r.vessel.flag} · {r.vessel.type}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono tabular-nums text-slate-300">
                        {when(r.crossing.entry)}–{fmtUTC(r.crossing.exit, false)}
                        {r.crossing.interpolated && <span className="text-slate-500" title="Part of the crossing lies between AIS reports (interpolated)"> ~</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-300" title={r.slowNullReason ?? undefined}>
                        {r.slowKm == null ? "—" : f1(r.slowKm)}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-400">{f1(r.crossing.inBufferKm)}</td>
                      <td className="px-2 py-1.5 text-right font-mono font-semibold tabular-nums" style={{ color: lvl?.color ?? "#64748b" }}>
                        {r.episode ? f2(r.episode.score) : <span className="text-[10px] font-normal">not scored</span>}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5" style={{ color: r.vessel.evidenceTier ? EVIDENCE_TIER_COLOR[r.vessel.evidenceTier] : "#94a3b8" }}>
                        {r.vessel.evidenceTier ? EVIDENCE_TIER_LABEL[r.vessel.evidenceTier] : "—"}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        <span className={r.reconstructed ? "text-orange-200" : "text-slate-400"}>
                          {r.reconstructed ? "reconstructed" : r.density ? DENSITY_LABEL[r.density] : "—"}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-1.5 text-[9.5px] leading-snug text-slate-600">
          Ranked by the precomputed Cable Risk Score of the matching pipeline episode, then slow distance. The browser does not compute scores; a crossing with no
          episode in alerts_deck.json or validation_report.json is “not scored”. ~ = interpolated between AIS reports.
        </p>

        {sel && asset && <ReplayInfo row={sel} from={p.from} to={p.to} t={p.replayT} assetId={asset.id} lineIds={asset.lineIds} />}
        {sel?.vessel.benchmark && snap.optical[sel.vessel.benchmark.windowId]?.map((o) => <OpticalCard key={o.id} ctx={o} />)}

        {asset && p.rows.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={() => p.onExport("json")} className="rounded-lg border border-white/10 px-2 py-2 text-[12px] text-slate-200 hover:bg-white/10">
              Export evidence · JSON
            </button>
            <button onClick={() => p.onExport("html")} className="rounded-lg border border-white/10 px-2 py-2 text-[12px] text-slate-200 hover:bg-white/10">
              Printable report · HTML
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}

function ReplayInfo({ row, from, to, t, assetId, lineIds }: { row: ForensicsRow; from: number; to: number; t: number | null; assetId: string; lineIds: string[] }) {
  const snap = useSnapshot();
  const th = snap.config.thresholds;
  const flag = firstAlertEpisode(row.vessel, th.alert, from, to);
  const fails = snap.failures.filter((f) => f.t >= from && f.t <= to && (f.windowId === row.vessel.benchmark?.windowId || failureOnAsset(f, { id: assetId, lineIds })));
  const st = t != null ? trackState(row.vessel.track, t) : null;
  return (
    <div className="mt-4 rounded-xl border border-orange-300/20 bg-orange-400/[0.05] p-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[13px] font-semibold text-white">{row.vessel.name}</div>
        <div className="font-mono text-[12px] tabular-nums text-slate-300">
          {st ? `${fmtUTC(t!, false)} UTC · SOG ${f1(st.sog)} kn` : "replay stopped"}
        </div>
      </div>
      <dl className="mt-2 space-y-1.5 text-[11.5px]">
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-slate-500">This crossing</dt>
          <dd className="text-slate-200">
            {row.episode
              ? `Episode on ${assetOrLineName(snap, row.episode.assetId)} scored ${f2(row.episode.score)} (${row.episode.score >= th.alert ? "at or above" : "below"} alert ${f2(th.alert)}) · from ${row.episode.source}.json`
              : "No pipeline episode matches this crossing: not scored."}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase tracking-wider text-orange-300">V.E.C.T.O.R. would have flagged</dt>
          <dd className="text-slate-200">
            {flag ? (
              <>
                {when(flag.start)} UTC · episode on {assetOrLineName(snap, flag.assetId)} scored {f2(flag.score)} ≥ {f2(th.alert)}
                {fails.map((f, i) => (
                  <span key={i} className="block text-slate-400">
                    {relTime(flag.start, f.t)} the sourced {failureName(snap, f)} failure ({when(f.t)} UTC)
                  </span>
                ))}
              </>
            ) : (
              "No episode of this vessel in the window reaches the alert threshold."
            )}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-[9.5px] leading-snug text-slate-600">
        The pipeline scores whole episodes and does not export a per-minute score, so the marker is the start of the first episode whose score is ≥ the alert
        threshold. The score points to whom to check; it does not prove intent.
      </p>
    </div>
  );
}

/**
 * Kontekst Sentinel-2 po incydencie (optical_context.json): gdzie według źródeł stał statek i co widać na zdjęciach.
 * Tylko pokazujemy wynik skryptu scripts/sentinel2/find_yi_peng_3.py; nic tu nie liczymy i nie zmieniamy wyniku.
 */
function OpticalCard({ ctx }: { ctx: OpticalContext }) {
  const best = ctx.scenes.find((s) => s.status === "measured") ?? null;
  const shown = ctx.scenes.filter((s) => s.chipZoom);
  const usable = shown.length;
  const counts = ctx.scenes.reduce<Record<string, number>>((a, s) => ((a[s.status] = (a[s.status] ?? 0) + 1), a), {});
  const unusable = Object.entries(counts)
    .filter(([k]) => k !== "measured" && k !== "position_only")
    .map(([k, n]) => `${n} ${OPTICAL_STATUS_LABEL[k as keyof typeof OPTICAL_STATUS_LABEL]}`);
  const sun = ctx.scenes.map((s) => s.sunElevationDeg);
  const date = (t: number) => fmtDateUTC(t).slice(0, 10);
  return (
    <div className="mt-4 rounded-xl border border-sky-300/20 bg-sky-400/[0.05] p-3">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-sky-300">{OPTICAL_SECTION_LABEL}</div>
      <div className="mt-1 text-[13px] font-semibold text-white">{ctx.title}</div>
      <p className="mt-1 text-[11.5px] leading-snug text-slate-300">{ctx.summary}</p>

      {best?.chipContext && best.chipZoom && (
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <Chip src={best.chipContext} alt={`Sentinel-2 ${date(best.t)}, 8 × 8 km around the reported position`}
            caption={`${date(best.t)} · 8 × 8 km`} sub="+ reported position · box = zoom" />
          <Chip src={best.chipZoom} alt={`Sentinel-2 ${date(best.t)}, 1.2 km zoom on the target`}
            caption={`${date(best.t)} ${fmtUTC(best.t, false)} UTC · zoom 1.2 km`}
            sub={best.target ? `~${best.target.lengthM} × ${best.target.widthM} m · ${best.target.distM} m from position` : ""} />
        </div>
      )}
      {shown.filter((s) => s !== best).length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          {shown.filter((s) => s !== best).map((s) => (
            <Chip key={s.itemId} src={s.chipZoom!} alt={`Sentinel-2 ${date(s.t)}, same zoom`}
              caption={`${date(s.t)} · same zoom`}
              sub={`${OPTICAL_STATUS_LABEL[s.status]}${s.target ? ` · ${s.target.distM} m from position` : ""}`} />
          ))}
        </div>
      )}

      <dl className="mt-2.5 space-y-1 text-[11px]">
        <div className="flex gap-2">
          <dt className="w-[92px] shrink-0 text-slate-500">Reported stay</dt>
          <dd className="text-slate-300">
            {date(ctx.stay.from)} – {date(ctx.stay.to)} at {ctx.reported.lat.toFixed(4)} N, {ctx.reported.lon.toFixed(4)} E ·{" "}
            {ctx.stay.sources.map((u, i) => (
              <a key={u} href={u} target="_blank" rel="noreferrer" className="underline decoration-dotted hover:text-white">
                source {i + 1}
              </a>
            )).reduce<React.ReactNode[]>((a, el, i) => (i ? [...a, ", ", el] : [el]), [])}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-[92px] shrink-0 text-slate-500">Scenes</dt>
          <dd className="text-slate-300">
            {ctx.scenes.length} checked · {usable} usable{unusable.length ? ` · ${unusable.join(", ")}` : ""}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-[92px] shrink-0 text-slate-500">Sun elevation</dt>
          <dd className="text-slate-300">
            {f1(Math.min(...sun))}–{f1(Math.max(...sun))}° at the 10:30 UTC pass: winter optical imagery over the Baltic is rare and dim
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-[92px] shrink-0 text-slate-500">Vessel</dt>
          <dd className="text-slate-300">{ctx.vesselName}, {ctx.vesselLengthM} m (sourced); measured length is a rough 10 m pixel extent</dd>
        </div>
      </dl>
      <p className="mt-2 text-[9.5px] leading-snug text-slate-500">{OPTICAL_CAVEAT}</p>
      <p className="mt-1 text-[9.5px] leading-snug text-slate-600">{ctx.license} · {ctx.source}</p>
    </div>
  );
}

function Chip({ src, alt, caption, sub }: { src: string; alt: string; caption: string; sub: string }) {
  return (
    <figure className="min-w-0">
      <a href={src} target="_blank" rel="noreferrer" title="Open full size">
        {/* statyczny eksport: zwykły <img> (next/image wymaga optymalizacji po stronie serwera) */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="aspect-square w-full rounded-md border border-white/10 object-cover [image-rendering:pixelated]" />
      </a>
      <figcaption className="mt-1 text-[10.5px] leading-tight text-slate-300">
        {caption}
        {sub && <span className="block text-slate-500">{sub}</span>}
      </figcaption>
    </figure>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
        <span className="grid h-4 w-4 place-items-center rounded-full bg-orange-400/20 font-mono text-[9.5px] text-orange-200">{n}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Czas UTC wpisywany jako tekst; zatwierdzany Enterem albo po wyjściu z pola, błędny format podświetlony. */
function DateField({ value, onCommit }: { value: number; onCommit: (t: number) => void }) {
  const [text, setText] = useState(isoInput(value));
  useEffect(() => setText(isoInput(value)), [value]);
  const t = fromInput(text);
  const commit = () => {
    if (t != null && t !== value) onCommit(t);
    else if (t == null) setText(isoInput(value));
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      placeholder="YYYY-MM-DD HH:MM"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className={`mt-0.5 block w-full rounded-lg border bg-[#0d1520] px-1.5 py-1 font-mono text-[11.5px] normal-case tracking-normal text-slate-100 ${
        t == null ? "border-red-400/60" : "border-white/10"
      }`}
    />
  );
}
