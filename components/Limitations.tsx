"use client";

import { useEffect, useState } from "react";
import { loadLimitations, type LimitationsData } from "@/lib/data/snapshot";
import { DATA_SOURCES } from "@/lib/sources";
import { fmtDateUTC, fmtUTC } from "@/lib/time";

/** Trzy warstwy możliwości (zarys, sekcja 7): każda pozycja z jednym zdaniem wyjaśnienia. */
const LAYERS: { title: string; tone: string; items: [string, string][] }[] = [
  {
    title: "Live in demo",
    tone: "#22c55e",
    items: [
      ["Cable Risk Score from AIS", "Proximity, anchor reach, behaviour and normal-traffic-zone distance; speed features everywhere, heading and jitter only where AIS is dense enough."],
      ["Position integrity checks", "Implied-speed jumps and duplicate MMSI flags computed in the pipeline on the recorded AIS."],
      ["Sentinel-1 echoes matched to live AIS", "The 29 Nov 04:58 UTC Sentinel-1C pass falls inside the AIS snapshot: on the Gdańsk anchorages 35 of 48 echoes match an AIS position and every AIS vessel in the observed area has an echo (36 vessels SAR confirmed in total, median offset 56 m). 2 weak echoes without AIS near pipelines are review cards. Matching uses the AIS position at the acquisition time; anchored vessels keep their last report for up to 1 h."],
      ["Low AIS reception is not a dark fleet", "At the Gulf of Finland entrance AIS explains 1 of 16 echoes: the shore receivers of our stream barely cover it, so the scene issues no dark-vessel cards. An echo a vessel with an uncertain AIS position could have reached is never called dark."],
      ["Sea state from Copernicus Marine", "Model wave height feeds the sensor blind spots; it is area model data, not a measurement at the vessel."],
      ["Sentinel-2 post-incident context", "Yi Peng 3 located at its reported Kattegat anchorage on a clear 27 Nov 2024 scene; context only, it does not identify the vessel or change the score."],
      ["Forensics on reconstructed tracks", "Eagle S, Yi Peng 3 and NewNew Polar Bear replayed from public reports, labelled as reconstructed."],
      ["Dated snapshot, triage decisions", "The header always shows the snapshot time; DISPATCH exports GeoJSON, DEFER and FALSE ALARM are logged in the session only (not yet saved as local zones)."],
    ],
  },
  {
    title: "Pilot-ready",
    tone: "#f59e0b",
    items: [
      ["ICEYE tasking", "On-demand SAR through Copernicus for public services, commercially for companies; plugs into the same evidence tier."],
      ["Sentinel-1C/1D on-board AIS", "Available to authorised entities only; not used in the demo."],
      ["Satellite AIS with full history", "Removes the dependence on our own recording and sparse terrestrial AIS."],
      ["As-built cable routes from the client", "Replaces schematic public routes; the data stays with the client."],
      ["Recommended actions", "Hail via VTS or Border Guard, USV dispatch, Galileo OSNMA-authenticated navigation for responding units."],
      ["Response Fit", "Which patrol vessel, helicopter or USV can reach the alert in time at the current sea state; operational only, never changes the score."],
      ["Offline build in the client network", "The same static build runs from a disk with zero internet requests."],
      ["Client separation by deployment", "Each client runs its own build with only its assets; authorities can receive incident exports."],
    ],
  },
  {
    title: "Roadmap (2027+)",
    tone: "#60a5fa",
    items: [
      ["Denser radar constellations", "ICEYE, IRIDE: shorter revisit than Sentinel-1."],
      ["On-board satellite processing", "Shorter time from pass to alert."],
      ["GNSS spoofing patterns and jamming maps", "Context for position integrity anomalies."],
      ["Live alerts and command-system integration", "The demo has no live mode by design."],
      ["More sea areas: North Sea", "Same engine, new registry and normal-traffic zones."],
      ["Ship-to-ship transfers", "The same episode engine applied to a different behaviour."],
    ],
  },
];

const CANNOT: [string, string][] = [
  ["Cannot see anchors underwater", "No satellite observes an anchor on the seabed. The score is inferred from vessel behaviour over the asset; physical proof comes from a port inspection, as with Eagle S."],
  ["Cannot prove intent", "The score points to whom to check. It is not evidence of a deliberate act."],
  ["Cannot stop a vessel", "V.E.C.T.O.R. informs a human decision. Outside territorial waters the action is shadow, hail and report — not stop."],
  ["No continuous satellite coverage", "AIS gives continuity; Sentinel-1 audits positions roughly once a day. A dark vessel is visible only during a pass."],
  ["Radar sees hulls, not names", "A matched echo confirms an AIS position at one moment; it does not identify the vessel. Echo lengths are rough (blur and side lobes add tens of metres), and an echo without AIS can be small craft, a structure or clutter."],
  ["Schematic cable routes", "Public routes are indicative; a pilot uses the client’s as-built routes."],
  ["Three reconstructed benchmarks only", "Thresholds were frozen before validation; we report consistency, not invented accuracy."],
];

export default function Limitations() {
  const [d, setD] = useState<LimitationsData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    loadLimitations()
      .then(setD)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const v = d?.validation ?? null;
  const commit = d?.manifest?.git.commit;
  const snapT = d?.manifest?.snapshot_utc ? Date.parse(d.manifest.snapshot_utc) : null;
  const passed = v ? v.benchmarks.filter((b) => b.pass).length : 0;
  const far = v?.false_alert_rate;

  return (
    <div className="fixed inset-0 overflow-y-auto bg-[#070b11] text-slate-200">
      <div className="mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <a href="/" className="rounded-lg border border-white/10 px-3 py-1.5 text-[12.5px] text-slate-300 hover:bg-white/10 hover:text-white">
            ← Back to the map
          </a>
          <div className="font-mono text-[11px] text-slate-500">
            {snapT ? `Snapshot · ${fmtDateUTC(snapT)} ${fmtUTC(snapT, false)} UTC` : "Snapshot · —"} · config {d?.config.version ?? "—"}
            {d?.config.frozen ? " frozen" : ""} · {commit ? commit.slice(0, 7) : "no commit"}
          </div>
        </div>
        <h1 className="mt-6 text-[28px] font-semibold tracking-tight text-white">Limitations &amp; Future Scaling</h1>
        <p className="mt-2 max-w-[760px] text-[14px] leading-relaxed text-slate-400">
          What runs in this demo today, what exists and plugs in at a client, and what comes later. Nothing in the demo is live: every screen shows a dated snapshot.
        </p>
        {err && <p className="mt-4 text-[13px] text-red-300">Failed to load data: {err}</p>}

        <h2 className="mb-3 mt-10 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">Three layers</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {LAYERS.map((l) => (
            <section key={l.title} className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
              <h3 className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.tone }} />
                {l.title}
              </h3>
              <ul className="mt-3 space-y-3">
                {l.items.map(([t, x]) => (
                  <li key={t}>
                    <div className="text-[13px] font-medium text-slate-100">{t}</div>
                    <div className="mt-0.5 text-[12px] leading-snug text-slate-400">{x}</div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <h2 className="mb-3 mt-10 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">What V.E.C.T.O.R. cannot do</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {CANNOT.map(([t, x]) => (
            <div key={t} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <div className="text-[13.5px] font-semibold text-white">{t}</div>
              <div className="mt-1 text-[12.5px] leading-snug text-slate-400">{x}</div>
            </div>
          ))}
        </div>

        <h2 className="mb-3 mt-10 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">Validation</h2>
        {!d ? (
          <p className="text-[13px] text-slate-500">Loading…</p>
        ) : !v ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-[14px] text-slate-300">Validation pending</div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500">Benchmarks</div>
                <div className="mt-1 text-[18px] font-semibold text-white">
                  Consistent with {passed} of {v.benchmarks.length} documented incidents
                </div>
                <div className="mt-1 text-[12px] text-slate-400">{v.summary.benchmarks}</div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500">Normal traffic</div>
                <div className="mt-1 text-[18px] font-semibold text-white">
                  {far ? `${far.n_alert_episodes} alerts per ${far.n_episodes} episodes in ${far.hours.toFixed(1)} hours` : v.summary.false_alerts}
                </div>
                <div className="mt-1 text-[12px] text-slate-400">{v.summary.false_alerts}</div>
              </div>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-[12.5px]">
                <thead className="text-[10.5px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-3">Incident</th>
                    <th className="py-1.5 pr-3">Result</th>
                    <th className="py-1.5 pr-3">Max episode score</th>
                    <th className="py-1.5">Damaged assets: episode score</th>
                  </tr>
                </thead>
                <tbody>
                  {v.benchmarks.map((b) => (
                    <tr key={b.id} className="border-t border-white/[0.06] align-top">
                      <td className="py-2 pr-3 text-slate-100">
                        {b.name}
                        {b.reconstructed && <span className="ml-1.5 text-[10px] uppercase tracking-wider text-orange-300">reconstructed</span>}
                      </td>
                      <td className={`py-2 pr-3 ${b.pass ? "text-emerald-300" : "text-amber-300"}`}>{b.pass ? "consistent" : "not consistent"}</td>
                      <td className="py-2 pr-3 font-mono">
                        {b.max_episode ? `${b.max_episode.score.toFixed(2)} (${b.max_episode.asset})` : "—"}
                      </td>
                      <td className="py-2 font-mono text-[11.5px] text-slate-400">
                        {b.damaged_assets.map((x) => `${x.asset}: ${x.episode_score != null ? x.episode_score.toFixed(2) : "no episode"}`).join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 text-[11.5px] text-slate-500">
              Thresholds frozen before validation: alert {v.frozen_config.alert}, high {v.frozen_config.high} · config {v.frozen_config.version}
              {v.frozen_config.commit ? ` · commit ${v.frozen_config.commit.slice(0, 7)}` : ""} · report generated {v.generated_utc}
            </div>
            {(v.concerns?.length ?? 0) > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-[12px] text-amber-200/80">Known concerns from the validation report ({v.concerns!.length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] leading-snug text-slate-400">
                  {v.concerns!.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        <h2 className="mb-3 mt-10 text-[12px] font-semibold uppercase tracking-[0.14em] text-slate-500">Data sources and licences</h2>
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full min-w-[720px] text-left text-[12.5px]">
            <thead className="bg-white/[0.03] text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2">Used for</th>
                <th className="px-3 py-2">Licence</th>
                <th className="px-3 py-2">Fetched</th>
              </tr>
            </thead>
            <tbody>
              {DATA_SOURCES.map((s) => {
                const m = s.manifestKey ? (d?.manifest?.sources[s.manifestKey] as { generated_utc?: string } | undefined) : undefined;
                return (
                  <tr key={s.name} className="border-t border-white/[0.06] align-top">
                    <td className="px-3 py-2">
                      <a href={s.url} target="_blank" rel="noreferrer" className="text-cyan-300/90 underline decoration-dotted hover:text-cyan-200">
                        {s.name}
                      </a>
                    </td>
                    <td className="px-3 py-2 text-slate-300">{s.usedFor}</td>
                    <td className="px-3 py-2">
                      <span className={s.nonCommercial ? "font-semibold text-amber-200" : "text-slate-300"}>{s.license}</span>
                      {s.nonCommercial && <span className="ml-1.5 rounded bg-amber-300/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider text-amber-200">non-commercial</span>}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{m?.generated_utc ? m.generated_utc.slice(0, 10) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11.5px] text-slate-500">
          TeleGeography routes (CC BY-NC-SA) and the EOX Sentinel-2 basemap (CC BY-NC-SA) are for this non-commercial demo only; a product needs licensed or client-supplied
          routes. Full list with scripts in README.md → Sources; fetch details in public/data/manifest.json.
        </p>
      </div>
    </div>
  );
}
