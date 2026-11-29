/**
 * Raport dowodowy trybu śledczego: JSON + drukowalny HTML, budowany w przeglądarce (bez serwera).
 * Zawiera wyłącznie wartości z plików pipeline'u i geometrię przecięć; nic tu nie jest przeliczane.
 */
import type { Snapshot } from "../data/snapshot";
import type { FeatureId } from "../data/contract";
import type { Asset } from "../types";
import { failureOnAsset, sarPassesOver } from "./helpers";
import { segmentLines, type Segment } from "./crossings";
import { featureValuesFor, firstAlertEpisode, type ForensicsRow } from "./rank";

export const RECONSTRUCTED_DISCLAIMER =
  "RECONSTRUCTED FROM PUBLIC REPORTS: benchmark tracks are interpolated between waypoints derived from cited public reporting, not recorded AIS. Positions carry uncertainty radii of kilometres; heading is not available.";

const iso = (t: number) => new Date(t).toISOString().replace(".000Z", "Z");
const stamp = (t: number) => iso(t).replace(/[-:]/g, "").replace(/(\d{8}T\d{4})\d{2}Z$/, "$1Z");

export interface ReportInput {
  snap: Snapshot;
  asset: Asset;
  segment: Segment;
  from: number;
  to: number;
  bufferKm: number;
  rows: ForensicsRow[];
  presetLabel?: string | null;
}

export function buildReport(i: ReportInput) {
  const { snap, asset, segment } = i;
  const lines = segmentLines(asset.parts, segment);
  const passes = sarPassesOver(snap, lines, i.from, i.to);
  const failures = snap.failures.filter((f) => f.t >= i.from && f.t <= i.to && failureOnAsset(f, asset));
  const otherFailures = snap.failures.filter((f) => f.t >= i.from && f.t <= i.to && !failures.includes(f));
  const anyReconstructed = i.rows.some((r) => r.reconstructed);
  const bench = [...new Set(i.rows.filter((r) => r.vessel.benchmark).map((r) => r.vessel.benchmark!.windowId))];
  const m = snap.manifest;
  const used = new Set(["alerts_deck.json", "tracks/snapshot.json", "tracks/benchmarks.json", "assets.json", "cables.geojson", "scoring_config.json", "validation_report.json", "sar_passes.json", "optical_context.json"]);

  return {
    report: "V.E.C.T.O.R. Maritime · Cable Cut Forensics",
    report_schema: 1,
    snapshot_utc: iso(snap.t),
    asset: {
      id: asset.id, name: asset.name, kind: asset.kind, operator: asset.operator, route_sources: asset.sources, route_quality: asset.quality,
    },
    segment: {
      part: segment.part, from_km: segment.part == null ? null : +segment.fromKm.toFixed(2), to_km: segment.part == null ? null : +segment.toKm.toFixed(2),
      description: segment.part == null ? "whole asset (all route parts)" : `route part ${segment.part + 1}, km ${segment.fromKm.toFixed(1)}–${segment.toKm.toFixed(1)}`,
      buffer_km: i.bufferKm,
    },
    window: { start_utc: iso(i.from), end_utc: iso(i.to), preset: i.presetLabel ?? null },
    sourced_failures_on_asset: failures.map((f) => ({ asset_id: f.assetId, line_id: f.lineId, failure_utc: iso(f.t), source: f.source, note: f.note })),
    other_sourced_failures_in_window: otherFailures.map((f) => ({ asset_id: f.assetId, line_id: f.lineId, failure_utc: iso(f.t), source: f.source })),
    ranked_vessels: i.rows.map((r, k) => {
      const fa = firstAlertEpisode(r.vessel, snap.config.thresholds.alert, i.from, i.to);
      const fv = featureValuesFor(r.vessel, r.episode);
      return {
        rank: k + 1,
        vessel: { id: r.vessel.id, name: r.vessel.name, mmsi: r.vessel.mmsi, imo: r.vessel.imo, flag: r.vessel.flag, ship_type: r.vessel.type, length_m: r.vessel.length },
        crossing: {
          entry_utc: iso(r.crossing.entry), exit_utc: iso(r.crossing.exit), in_buffer_km: +r.crossing.inBufferKm.toFixed(2),
          min_distance_m: Math.round(r.crossing.minDistKm * 1000), ais_reports_in_buffer: r.crossing.reports, interpolated_between_reports: r.crossing.interpolated,
        },
        score_status: r.episode ? "scored" : "not scored",
        cable_risk_score: r.episode?.score ?? null,
        episode: r.episode
          ? { asset_or_line_id: r.episode.assetId, start_utc: iso(r.episode.start), end_utc: iso(r.episode.end), score: r.episode.score, source_file: `${r.episode.source}.json` }
          : null,
        slow_distance_km: r.slowKm,
        evidence_tier: r.vessel.evidenceTier,
        data_density: r.reconstructed ? "reconstructed" : r.density,
        features: Object.fromEntries(
          (Object.keys(fv) as FeatureId[]).map((f) => [f, { value: fv[f].value, null_reason: fv[f].value == null ? fv[f].reason ?? "missing" : null }]),
        ) as Record<FeatureId, { value: number | null; null_reason: string | null }>,
        first_alert_level_episode: fa ? { asset_or_line_id: fa.assetId, start_utc: iso(fa.start), score: fa.score } : null,
      };
    }),
    post_incident_optical_context: bench.flatMap((id) => snap.optical[id] ?? []).map((o) => ({
      title: o.title,
      summary: o.summary,
      reported_position: o.reported,
      reported_stay: { from_utc: iso(o.stay.from), to_utc: iso(o.stay.to), sources: o.stay.sources },
      scenes: o.scenes.map((s) => ({
        item_id: s.itemId, datetime_utc: iso(s.t), status: s.status, sun_elevation_deg: s.sunElevationDeg,
        target: s.target ? { lat: s.target.lat, lon: s.target.lon, distance_from_reported_position_m: s.target.distM, length_m: s.target.lengthM, width_m: s.target.widthM } : null,
      })),
      caveat: o.note,
      source: o.source,
      license: o.license,
    })),
    sar_passes_in_window: passes
      ? passes.map((g) => ({ satellite: g.sat, start_utc: iso(g.t), orbit: g.orbit, scenes: g.scenes.map((s) => s.name) }))
      : "sar_passes.json not loaded",
    config: {
      scoring_config_version: snap.config.version, frozen: snap.config.frozen, thresholds: snap.config.thresholds,
      sha256: m?.scoring_config.sha256 ?? null, committed_in: m?.scoring_config.committed_in ?? null,
    },
    data: { commit: m?.git.commit ?? null, dirty: m?.git.dirty ?? null, branch: m?.git.branch ?? null },
    data_provenance: {
      synthetic_vessels: snap.synthetic,
      reconstructed_tracks: anyReconstructed,
      reconstructed_disclaimer: RECONSTRUCTED_DISCLAIMER,
      benchmark_sources: Object.fromEntries(bench.map((id) => [id, snap.benchmarkMeta[id]?.waypoints.map((w) => ({ t: w.t, uncertainty_m: w.uncertainty_m, source: w.source, note: w.note })) ?? []])),
      files: m?.files.filter((f) => used.has(f.path)) ?? [],
    },
    method: [
      "Crossings: track positions (and points interpolated between reports up to scoring_config.episode.max_gap_s apart) within the buffer of the selected segment and window.",
      "Ranking: precomputed Cable Risk Score of the matching episode (computed only in Python, scripts/scoring); then pipeline slow distance; then distance in buffer. No score is computed in the browser.",
      "Feature values are published only for each vessel's top-scored episode; other episodes show null_reason 'features_only_for_top_episode'.",
      "The score points to whom to check. It is not proof of intent; the anchor is not observable from orbit.",
    ],
  };
}

export type ForensicsReport = ReturnType<typeof buildReport>;

export function reportFilename(r: ForensicsReport, ext: "json" | "html") {
  return `vector_forensics_${r.asset.id}_${stamp(Date.parse(r.window.start_utc))}-${stamp(Date.parse(r.window.end_utc))}.${ext}`;
}

const esc = (v: unknown) =>
  String(v ?? "—").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** shared_with: eksport z przestrzeni klienta, udostępniany służbom (przypadek współdzielenia incydentu). */
export function reportHtml(r: ForensicsReport & { shared_with?: string }): string {
  const row = (cells: unknown[]) => `<tr>${cells.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`;
  const head = (cells: string[]) => `<tr>${cells.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>`;
  const sar = Array.isArray(r.sar_passes_in_window) ? r.sar_passes_in_window : [];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(`Forensics · ${r.asset.name}`)}</title>
<style>body{font:12px/1.45 system-ui,sans-serif;color:#111;margin:24px;max-width:1100px}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:22px 0 6px;text-transform:uppercase;letter-spacing:.06em}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:3px 6px;text-align:left;vertical-align:top}th{background:#eee}.warn{border:2px solid #b45309;background:#fffbeb;padding:8px;margin:10px 0}
.meta{color:#444}code{font-size:11px}@media print{body{margin:0}}</style></head><body>
<h1>${esc(r.report)}</h1>
<div class="meta">Asset: <b>${esc(r.asset.name)}</b> (${esc(r.asset.id)}) · segment: ${esc(r.segment.description)} · buffer ${esc(r.segment.buffer_km)} km<br>
Window: ${esc(r.window.start_utc)} – ${esc(r.window.end_utc)}${r.window.preset ? ` · preset: ${esc(r.window.preset)}` : ""} · snapshot ${esc(r.snapshot_utc)}<br>
Scoring config ${esc(r.config.scoring_config_version)} (${r.config.frozen ? "frozen" : "draft"}, sha256 <code>${esc(r.config.sha256?.slice(0, 16))}</code>, committed in <code>${esc(r.config.committed_in?.slice(0, 10))}</code>) · data commit <code>${esc(r.data.commit?.slice(0, 10))}</code>${r.data.dirty ? " (uncommitted changes)" : ""}${r.shared_with ? `<br>Shared with: <b>${esc(r.shared_with)}</b>` : ""}</div>
${r.data_provenance.reconstructed_tracks ? `<div class="warn"><b>${esc(r.data_provenance.reconstructed_disclaimer)}</b></div>` : ""}
${r.data_provenance.synthetic_vessels ? `<div class="warn"><b>SYNTHETIC VESSELS:</b> vessel data in this snapshot is sample data.</div>` : ""}
<h2>Sourced failure times</h2>
<table>${head(["Asset / line", "Failure (UTC)", "Source"])}${r.sourced_failures_on_asset.map((f) => row([f.asset_id ?? f.line_id, f.failure_utc, f.source])).join("") || row(["none on this asset in window", "", ""])}
${r.other_sourced_failures_in_window.map((f) => row([`${f.asset_id ?? f.line_id} (other asset)`, f.failure_utc, f.source])).join("")}</table>
<h2>Ranked vessels (${r.ranked_vessels.length})</h2>
<table>${head(["#", "Vessel", "Flag / type", "Entry – exit (UTC)", "In buffer km", "Slow dist. km", "Score", "Evidence tier", "Data"])}
${r.ranked_vessels.map((v) => row([v.rank, `${v.vessel.name} · MMSI ${v.vessel.mmsi}`, `${v.vessel.flag} / ${v.vessel.ship_type}`, `${v.crossing.entry_utc} – ${v.crossing.exit_utc}${v.crossing.interpolated_between_reports ? " (interpolated)" : ""}`, v.crossing.in_buffer_km, v.slow_distance_km ?? "—", v.cable_risk_score ?? "not scored", v.evidence_tier, v.data_density])).join("")}</table>
<h2>Feature values (null = not computed, with reason)</h2>
<table>${head(["Vessel", "Speed drop", "Heading/COG divergence", "Slow distance", "Speed jitter", "First alert-level episode"])}
${r.ranked_vessels.map((v) => row([v.vessel.name, ...(["speed_drop", "heading_divergence", "slow_distance", "speed_jitter"] as const).map((f) => (v.features[f].value != null ? v.features[f].value : `null: ${v.features[f].null_reason}`)), v.first_alert_level_episode ? `${v.first_alert_level_episode.start_utc} · ${v.first_alert_level_episode.asset_or_line_id} · ${v.first_alert_level_episode.score}` : "—"])).join("")}</table>
<h2>Sentinel-1 passes over the segment in window</h2>
${Array.isArray(r.sar_passes_in_window) ? `<table>${head(["Satellite", "Start (UTC)", "Orbit", "Scenes"])}${sar.map((p) => row([p.satellite, p.start_utc, p.orbit, p.scenes.join(", ")])).join("") || row(["no pass in window", "", "", ""])}</table>` : `<p>${esc(r.sar_passes_in_window)}</p>`}
${r.post_incident_optical_context.map((o) => `<h2>Post-incident context: ${esc(o.title)}</h2><p>${esc(o.summary)}</p>
<p class="meta">Reported position ${esc(o.reported_position.lat)} N, ${esc(o.reported_position.lon)} E (${esc(o.reported_position.source)}) · reported stay ${esc(o.reported_stay.from_utc)} – ${esc(o.reported_stay.to_utc)}</p>
<table>${head(["Scene", "Time (UTC)", "Status", "Sun elev.", "Target"])}${o.scenes.map((s) => row([s.item_id, s.datetime_utc, s.status, `${s.sun_elevation_deg}°`, s.target ? `${s.target.lat}, ${s.target.lon} · ${s.target.distance_from_reported_position_m} m from position${s.target.length_m != null ? ` · ~${s.target.length_m} × ${s.target.width_m} m` : ""}` : "—"])).join("")}</table>
<div class="warn">${esc(o.caveat)}</div><p class="meta">${esc(o.license)} · ${esc(o.source)}</p>`).join("")}
${Object.keys(r.data_provenance.benchmark_sources).length ? `<h2>Reconstructed track waypoints and sources</h2><table>${head(["Benchmark", "Time (UTC)", "Uncertainty", "Source", "Note"])}${Object.entries(r.data_provenance.benchmark_sources).flatMap(([id, ws]) => ws.map((w) => row([id, w.t, `${Math.round(w.uncertainty_m / 1000)} km`, w.source, w.note]))).join("")}</table>` : ""}
<h2>Method</h2><ul>${r.method.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
<h2>Data files</h2><table>${head(["File", "sha256"])}${r.data_provenance.files.map((f) => row([f.path, f.sha256])).join("")}</table>
</body></html>`;
}
