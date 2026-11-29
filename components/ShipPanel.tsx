"use client";

import { useMemo } from "react";
import { blindSpots } from "@/lib/data/blindSpots";
import {
  HIGH_SEA_STATE_HS_M, SAR_AUDIT_WINDOW_H, TRAP_LABEL, nearestTrap, orbitLabel, passNear, satShort, seaStateAt, trapName,
  trapSourceShort, trapsAt,
} from "@/lib/data/context";
import type { FeatureId, TrapType } from "@/lib/data/contract";
import { isAlert, type Snapshot } from "@/lib/data/snapshot";
import { FLAGS } from "@/lib/flags";
import { fmtLat, fmtLon, nearestOnParts, type LL } from "@/lib/geo";
import {
  BEHAVIOUR_BASIS, CATEGORY_COLOR, CATEGORY_LABEL, EVIDENCE_HINT, EVIDENCE_LABEL, EVIDENCE_TIER_COLOR, EVIDENCE_TIER_HINT, EVIDENCE_TIER_LABEL,
  CABLE_ROUTE_CONTEXT, FEATURE_BASIS_LABEL, FEATURE_LABEL, INCIDENT_LABEL, SCORE_CAP, SEVERITY_COLOR, SHIP_COLOR, SHIP_TYPE_LABEL, nullReason, riskLevel,
} from "@/lib/labels";
import { behaviourCap } from "@/lib/alerts";
import { MIN, f1, f2, fmtAgo, fmtDayMonth, fmtDur, fmtUTC } from "@/lib/time";
import { stateAt } from "@/lib/track";
import type { Incident, Ship, Vessel } from "@/lib/types";
import type { Mission } from "@/lib/mission";
import { RESPONSE } from "@/lib/response/units";
import { useSnapshot } from "./SnapshotContext";
import { VesselSarSection } from "./SarEvidence";

interface Props {
  ship: Vessel;
  mission: Mission;
  t: number;
  rangeH: number;
  following: boolean;
  closeUpActive: boolean;
  onClose: () => void;
  onPreview: (inc: Incident) => void;
  onCloseUp: () => void;
  onFollow: () => void;
  onDecision: (d: "DISPATCH" | "DEFER" | "FALSE_ALARM") => void;
}

const DIMS: [keyof Ship["risk"]["dims"], string][] = [
  ["proximity", "Cable / pipeline proximity"],
  ["anchor", "Anchor reach (depth vs chain)"],
  ["behavior", "Behaviour anomaly (AIS)"],
  ["trap", "Distance from normal-traffic zones"],
];

/** Jedno zdanie: co dany czynnik znaczy dla tego statku. */
function dimHint(k: keyof Ship["risk"]["dims"], v: number, behaviourMissing: boolean): string | null {
  if (k === "behavior" && behaviourMissing) return "Not computed: neutral value, neither raises nor lowers the risk.";
  if (k === "proximity") return v >= 0.7 ? "Passed very close to the asset." : v > 0 ? "Inside the asset buffer." : "Outside the asset buffer.";
  if (k === "anchor") return v >= 0.7 ? "Anchor can reach the seabed here." : v > 0.3 ? "Depth or anchor reach uncertain (near the limit or not known)." : "Water too deep for this vessel's anchor.";
  if (k === "trap") return v >= 0.7 ? "Far from places where slow movement is normal." : "Close to a normal-traffic zone.";
  return null;
}

const ALL_TRAP_TYPES: TrapType[] = ["anchorage", "wind_farm", "platform", "port_approach", "tss", "fairway"];
/** Kontekst liczymy co 5 min czasu osi, nie w każdej klatce odtwarzania. */
const CTX_STEP = 5 * MIN;
const TRAP_SEARCH_KM = 50;

const fmtKm = (km: number) => `${km < 10 ? km.toFixed(2) : km.toFixed(1)} km`;

const FEATURES: FeatureId[] = ["speed_drop", "heading_divergence", "slow_distance", "speed_jitter"];

/** Pochodzenie progów: wersja configu i commit, w którym go zapisano (z manifest.json). */
function configProvenance(snap: Snapshot): string {
  const c = snap.manifest?.scoring_config;
  const state = snap.config.frozen ? "frozen" : "draft";
  const commit = !c ? "no manifest" : c.committed_in ? `commit ${c.committed_in.slice(0, 7)}${c.modified_since_commit ? " + changes" : ""}` : "uncommitted";
  return `config ${snap.config.version} · ${state} · ${commit}`;
}

export default function ShipPanel(p: Props) {
  const { ship, t } = p;
  const snap = useSnapshot();
  const st = stateAt(ship, t);
  const off = st.ais === "off";
  const pos: LL = off ? [st.kLat, st.kLon] : [st.aLat, st.aLon];
  let near = { km: Infinity, name: "", sources: [] as string[] };
  for (const a of snap.assets) {
    if (a.inactive) continue;
    const n = nearestOnParts(pos, a.parts);
    if (n.km < near.km) near = { km: n.km, name: a.name, sources: a.sources };
  }
  const lvl = riskLevel(ship.risk.score, snap.config.thresholds);
  const showDecision = isAlert(ship, snap);
  const activeInc = ship.incidents.find((i) => t >= i.start && t <= i.end);
  // kontekst w pozycji i chwili z osi czasu (zaokrąglonej do CTX_STEP)
  const tb = Math.min(snap.t, Math.round(t / CTX_STEP) * CTX_STEP);
  const ctx = useMemo(() => {
    const s0 = stateAt(ship, tb);
    const p0: LL = s0.ais === "on" ? [s0.aLat, s0.aLon] : [s0.kLat, s0.kLon];
    const sea = snap.seaState ? seaStateAt(snap.seaState, p0, tb) : null;
    const pass = snap.sarCatalog ? passNear(snap.sarCatalog, p0, tb) : null;
    const hs = sea?.hsCell ?? sea?.hsP90 ?? null;
    return {
      nearest: nearestTrap(p0, snap.traps, ALL_TRAP_TYPES, TRAP_SEARCH_KM),
      inside: trapsAt(p0, snap.traps, ALL_TRAP_TYPES),
      sea, pass, hs,
      blind: blindSpots({ pass, sarCatalogLoaded: !!snap.sarCatalog, hs }),
    };
  }, [ship, snap, tb]);
  const hs = ctx.hs;
  const tier = ship.evidenceTier;
  const role = RESPONSE.roles[p.mission.role];
  const zeroing = new Set(snap.config.traps.zeroing_types);
  const behaviourMissing = FEATURES.every((f) => ship.risk.features[f] === "missing");
  const cap = behaviourCap(snap.config);
  // wynik na suficie all_null_score_cap: tylko opis, wartość z pliku bez zmian
  const capped = behaviourMissing && cap != null && Math.abs(ship.risk.score - cap) < 1e-9;
  // czynniki wyniku od najmocniejszego; średnia geometryczna, więc najniższy czynnik najmocniej ciągnie w dół
  const drivers = [...DIMS]
    .sort((a, b) => ship.risk.dims[b[0]] - ship.risk.dims[a[0]])
    .map(([k, label]) => [k, label, dimHint(k, ship.risk.dims[k], behaviourMissing)] as const);

  return (
    <aside className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0a1018]/92 shadow-2xl shadow-black/60 backdrop-blur-md">
      {/* nagłówek */}
      <header className="relative border-b border-white/[0.07] px-5 pb-4 pt-4">
        <button
          onClick={p.onClose}
          aria-label="Close"
          className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.8"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: SHIP_COLOR[ship.type] }} />
          {SHIP_TYPE_LABEL[ship.type]} · {FLAGS[ship.flag]?.name ?? ship.flag}
        </div>
        <h2 className="mt-1 pr-8 text-[22px] font-semibold tracking-tight text-white">{ship.name}</h2>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-slate-300">
          <span>MMSI {ship.mmsi}</span>
          {known(ship.imo) && <span>IMO {ship.imo}</span>}
          {known(ship.callsign) && <span>{ship.callsign}</span>}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Chip color={lvl.color}>{lvl.label} risk</Chip>
          <Chip
            color={CATEGORY_COLOR[ship.risk.category]}
            title="Behaviour pattern assigned by the pipeline. It describes how the vessel moves, separately from the risk score."
          >
            Pattern: {CATEGORY_LABEL[ship.risk.category].toLowerCase()}
          </Chip>
          <Chip color={off ? "#ef4444" : "#22c55e"} pulse={off}>
            {off ? `AIS OFF · ${fmtDur(t - st.kT)}` : "AIS active"}
          </Chip>
          {activeInc && <Chip color="#ef4444" pulse>{INCIDENT_LABEL[activeInc.type]} — now</Chip>}
          <Chip color={behaviourMissing ? "#64748b" : "#34d399"} title={(behaviourMissing ? BEHAVIOUR_BASIS.position : BEHAVIOUR_BASIS.backed).hint}>
            {behaviourMissing ? BEHAVIOUR_BASIS.position.label : `${BEHAVIOUR_BASIS.backed.label} · ${FEATURES.filter((f) => ship.risk.features[f] !== "missing").length}/4`}
          </Chip>
        </div>
      </header>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {/* wynik naukowy + poziom dowodu (zamrożony w pipeline) */}
        <Section title="Cable Risk Score" aside={configProvenance(snap)}>
          <div className="flex items-end gap-4">
            <div className="font-mono text-[40px] font-semibold leading-none tabular-nums" style={{ color: lvl.color }}>
              {capped ? `≤${f2(ship.risk.score)}` : f2(ship.risk.score)}
            </div>
            <div className="pb-1 text-[12px] leading-tight text-slate-400">
              Evidence tier
              <div className="mt-0.5 text-[13px] font-medium" style={{ color: tier ? EVIDENCE_TIER_COLOR[tier] : "#f1f5f9" }}>
                {tier ? EVIDENCE_TIER_LABEL[tier] : EVIDENCE_LABEL[ship.evidence]}
              </div>
            </div>
          </div>
          <div className="mt-1 text-[11.5px] text-slate-500">
            {tier ? EVIDENCE_TIER_HINT[tier] : EVIDENCE_HINT[ship.evidence]} Computed in the pipeline with the frozen config; the browser does not change it.
          </div>
          {capped && cap != null && (
            <div className="mt-1.5 rounded-md border border-dashed border-slate-500/50 px-2 py-1 text-[11.5px] leading-snug text-slate-300">
              {SCORE_CAP.hint(f2(cap), f2(snap.config.thresholds.high))}
            </div>
          )}
        </Section>

        {/* echo Sentinel-1 dopasowane do AIS: „to jest ten statek z satelity” */}
        {"sar" in ship && ship.sar && <VesselSarSection sar={ship.sar} name={ship.name} />}

        {/* dlaczego taki poziom: czynniki wyniku od najsilniejszego */}
        <Section title={`Why ${lvl.label} risk?`}>
          <div className="space-y-2">
            {drivers.map(([k, label, hint]) => {
              const v = ship.risk.dims[k];
              const c = k === "behavior" && behaviourMissing ? "#64748b" : v >= 0.7 ? "#ef4444" : v >= 0.4 ? "#f59e0b" : "#64748b";
              return (
                <div key={k}>
                  <div className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="text-slate-200">{label}</span>
                    <span className="font-mono tabular-nums text-slate-200">{f2(v)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="h-full rounded-full" style={{ width: `${Math.max(2, v * 100)}%`, background: c }} />
                  </div>
                  {hint && <div className="mt-0.5 text-[11px] text-slate-400">{hint}</div>}
                </div>
              );
            })}
          </div>
          <ul className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-3">
            {ship.risk.reasons.map((r, i) => (
              <li key={i} className="flex gap-2 text-[12.5px] leading-snug text-slate-300">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                {r}
              </li>
            ))}
          </ul>
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[11.5px]">
            <dt className="section-title col-span-2 mb-0.5">Behaviour features (AIS)</dt>
            {FEATURES.map((f) => {
              const fv = ship.featureValues?.[f];
              return (
                <div key={f} className="contents">
                  <dt className="text-slate-400">{FEATURE_LABEL[f]}</dt>
                  <dd className={`text-right ${ship.risk.features[f] === "real" ? "text-emerald-300" : "text-slate-300"}`}>
                    {fv && fv.value != null ? <span className="mr-1.5 font-mono text-slate-100">{f2(fv.value)}</span> : null}
                    {FEATURE_BASIS_LABEL[ship.risk.features[f]]}
                    {fv && fv.value == null && fv.null_reason ? <span className="text-slate-400"> · {nullReason(fv.null_reason)}</span> : null}
                  </dd>
                </div>
              );
            })}
          </dl>
          {behaviourMissing && (
            <div className="mt-2.5 text-[11.5px] leading-snug text-slate-400">
              No behaviour feature could be computed, so behaviour counts as neutral {f2(0.5)}. The score then rests on distance, depth and zone clearance, and cannot exceed about {f2(Math.pow(0.5, 1 / 4))}.
            </div>
          )}
        </Section>

        {/* podejrzana aktywność */}
        <Section title="Suspicious activity">
          {ship.incidents.length === 0 ? (
            <div className="text-[12.5px] text-slate-300">
              No logged incident in the last 30 days.
              {lvl.label !== "low" && <span className="text-slate-400"> The {lvl.label} risk comes from the score factors above.</span>}
            </div>
          ) : (
            <div className="space-y-2">
              {ship.incidents.map((inc) => (
                <div key={inc.id} className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3" style={{ borderLeft: `3px solid ${SEVERITY_COLOR[inc.severity]}` }}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium leading-snug text-white">{inc.title}</div>
                      <div className="mt-0.5 text-[11.5px] text-slate-400">
                        {inc.ongoing ? <span className="text-red-300">ongoing</span> : fmtAgo(snap.t - inc.end)} · {fmtDur(inc.end - inc.start)} · {EVIDENCE_LABEL[inc.evidence]}
                      </div>
                    </div>
                    <button
                      onClick={() => p.onPreview(inc)}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-300/30 bg-red-500/15 px-2.5 py-1.5 text-[12px] font-medium text-red-100 transition hover:bg-red-500/25"
                    >
                      <svg width="10" height="10" viewBox="0 0 14 14" fill="currentColor"><path d="M3 1.5v11l9.5-5.5z" /></svg>
                      Preview
                    </button>
                  </div>
                  <div className="mt-1.5 text-[11.5px] text-slate-500">
                    {inc.status}
                    {inc.trackReconstructed && <span className="ml-1.5 text-amber-300/80">· reconstructed track</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        {/* dane na żywo */}
        <Section title={off ? "Last known position (AIS)" : "AIS data"} aside={`${fmtUTC(t)} UTC`}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            <Field label="Position" mono wide>
              {fmtLat(pos[0])} · {fmtLon(pos[1])}
            </Field>
            <Field label="SOG" mono>{off ? "—" : `${f1(st.sog)} kn`}</Field>
            <Field label="COG" mono>{off ? "—" : `${Math.round(st.cog).toString().padStart(3, "0")}°`}</Field>
            <Field label="Nav status">{ship.navStatus}</Field>
            <Field label="AIS class">{ship.aisClass ? `Class ${ship.aisClass}` : "—"}</Field>
            <Field label="Last message" mono>
              <span className={off ? "text-red-300" : ""}>{off ? `${fmtDur(t - st.kT)} ago` : "< 1 min"}</span>
            </Field>
            <Field label="Nearest infrastructure" wide source={[...new Set(near.sources.map(trapSourceShort))].join(" · ")}>
              <span className={near.km < 1 ? "text-red-300" : near.km < 3 ? "text-amber-200" : ""}>
                {near.name} — {near.km < 1 ? `${Math.round(near.km * 1000)} m` : `${f1(near.km)} km`}
              </span>
            </Field>
            <Field label="Destination / ETA" mono>
              {known(ship.destination) ? ship.destination : <NoData />} · {ship.eta == null ? <NoData /> : `${fmtDayMonth(ship.eta)} ${fmtUTC(ship.eta, false)}`}
            </Field>
            <Field label="Dimensions / draught" mono>
              {ship.length && ship.beam ? `${ship.length}×${ship.beam} m` : <NoData />} · {ship.draught ? `${f1(ship.draught)} m` : <NoData />}
            </Field>
            {ship.built != null && <Field label="Built" mono>{ship.built}</Field>}
          </dl>
        </Section>

        {/* kontekst z danych źródłowych */}
        <Section title="Context" aside={`${fmtDayMonth(tb)} ${fmtUTC(tb, false)} UTC · vessel position`}>
          <p className="mb-2.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2.5 py-1.5 text-[11.5px] leading-snug text-slate-300">
            {CABLE_ROUTE_CONTEXT}
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            <Field
              label="Normal-traffic zone"
              wide
              source={
                ctx.inside.length
                  ? [...new Set(ctx.inside.map((z) => trapSourceShort(z.source)))].join(" · ")
                  : ctx.nearest
                    ? `${trapSourceShort(ctx.nearest.trap.source)} · ${ctx.nearest.trap.quality}`
                    : "EMODnet · OSM"
              }
            >
              {!snap.traps.length ? (
                <NoData>traps.geojson not loaded</NoData>
              ) : ctx.inside.length ? (
                <span>
                  Inside: {[...new Set(ctx.inside.map((z) => (z.type === "tss" ? "TSS" : TRAP_LABEL[z.type])))].join(", ")}
                  <span className="text-slate-400">
                    {ctx.inside.some((z) => zeroing.has(z.type)) ? " · zeroes the score" : " · context only, does not change the score"}
                  </span>
                </span>
              ) : ctx.nearest ? (
                <span>
                  Outside · nearest {trapName(ctx.nearest.trap)} <span className="font-mono tabular-nums">{fmtKm(ctx.nearest.km)}</span>
                  {!zeroing.has(ctx.nearest.trap.type) && <span className="text-slate-400"> · context only</span>}
                </span>
              ) : (
                <span className="text-slate-300">Outside · none within {TRAP_SEARCH_KM} km</span>
              )}
            </Field>
            <Field
              label="Wave height Hs"
              mono
              source={ctx.sea ? `Copernicus Marine · ${ctx.sea.hsCell != null ? "grid cell" : "area p90"} · model` : "Copernicus Marine"}
            >
              {hs == null ? (
                <span title="No sea_state.json window covers this position and time."><NoData /></span>
              ) : (
                <span className={hs > HIGH_SEA_STATE_HS_M ? "text-amber-200" : ""} title={`${ctx.sea!.dataset} · model data for the area, not a measurement at the vessel`}>
                  {f1(hs)} m
                </span>
              )}
            </Field>
            <Field label="Wind" source="Copernicus Marine · not in sea_state.json">
              <NoData />
            </Field>
            <Field label={`Sentinel-1 pass ±${SAR_AUDIT_WINDOW_H} h`} wide source="Copernicus Sentinel-1 · CDSE catalogue">
              {!snap.sarCatalog ? (
                <NoData>sar_passes.json not loaded</NoData>
              ) : ctx.pass ? (
                <span className="font-mono tabular-nums" title={ctx.pass.name}>
                  {satShort(ctx.pass.sat)} · {fmtDayMonth(ctx.pass.t)} {fmtUTC(ctx.pass.t, false)} UTC · {orbitLabel(ctx.pass.orbit)}
                  <span className="text-slate-400">
                    {" "}({fmtDur(Math.abs(ctx.pass.t - tb))} {ctx.pass.t <= tb ? "before" : "after"})
                  </span>
                </span>
              ) : (
                <span className="text-slate-300">No SAR pass in window</span>
              )}
            </Field>
          </dl>
        </Section>

        {/* ograniczenia: z reguł na danych kontekstu (lib/data/blindSpots.ts) */}
        <section className="px-5 pt-5">
          <details open className="group">
            <summary className="mb-2.5 flex cursor-pointer list-none items-baseline justify-between gap-2">
              <h3 className="section-title">
                <span className="mr-1 inline-block transition group-open:rotate-90">›</span>Sensor blind spots
              </h3>
              <span className="font-mono text-[11px] text-slate-400">{ctx.blind.length}</span>
            </summary>
            <ul className="space-y-2 text-[12px] leading-snug text-slate-300">
              {ctx.blind.map((b) => (
                <li key={b.id} className="flex gap-2">
                  <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-amber-300/70" />
                  <span>
                    {b.text}
                    <span className="block text-[11px] text-slate-400">{b.basis}</span>
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </section>
        {/* akcje replay */}
        <div className="grid grid-cols-2 gap-2 px-5 pt-5">
          <button
            onClick={p.onCloseUp}
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-medium transition ${
              p.closeUpActive
                ? "border-cyan-300/50 bg-cyan-400/20 text-cyan-50"
                : "border-cyan-300/25 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20"
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="7" cy="7" r="5" /><path d="M11 11l3.5 3.5M5.5 4.8v4.4L9.2 7z" fill="currentColor" /></svg>
            Close-up replay · {p.rangeH} h
          </button>
          <button
            onClick={p.onFollow}
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-medium transition ${
              p.following ? "border-white/30 bg-white/15 text-white" : "border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/10"
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="8" cy="8" r="2.2" fill="currentColor" /><path d="M8 1v3M8 12v3M1 8h3M12 8h3" /></svg>
            {p.following ? "Camera following" : "Follow with camera"}
          </button>
        </div>

        <div className="h-5" />
        {/* cień nad stopką: sygnał, że treść przewija się dalej */}
        <div className="pointer-events-none sticky bottom-0 -mt-8 h-8 bg-gradient-to-t from-[#0a1018] to-transparent" />
      </div>

      {showDecision && (
        <footer className="grid grid-cols-3 gap-2 border-t border-white/[0.07] bg-black/20 px-4 py-3">
          <DecisionBtn primary color="#ef4444" onClick={() => p.onDecision("DISPATCH")} sub={role.dispatch_label} title={`${role.dispatch_note} Exports GeoJSON.`}>DISPATCH</DecisionBtn>
          <DecisionBtn color="#f59e0b" onClick={() => p.onDecision("DEFER")} sub="monitor">DEFER</DecisionBtn>
          <DecisionBtn color="#94a3b8" onClick={() => p.onDecision("FALSE_ALARM")} sub="save as normal zone">FALSE ALARM</DecisionBtn>
        </footer>
      )}
    </aside>
  );
}

function Section({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section className="px-5 pt-5">
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <h3 className="section-title shrink-0">{title}</h3>
        {aside && <span className="truncate font-mono text-[11px] text-slate-400">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children, mono, wide, source }: { label: string; children: React.ReactNode; mono?: boolean; wide?: boolean; source?: string }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-[11px] uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-[13px] text-slate-100 ${mono ? "font-mono tabular-nums" : ""}`}>{children}</dd>
      {source && <dd className="mt-0.5 text-[11px] text-slate-400/90">{source}</dd>}
    </div>
  );
}

function NoData({ children }: { children?: React.ReactNode }) {
  return <span className="font-sans text-slate-400">{children ?? "no data"}</span>;
}

/** Pole podane w pliku (nie „—” z loadera i nie puste). */
const known = (v: string | null | undefined) => !!v && v !== "—";

function Chip({ color, children, pulse, title }: { color: string; children: React.ReactNode; pulse?: boolean; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium"
      style={{ borderColor: color + "55", background: color + "1a", color }}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${pulse ? "animate-pulse" : ""}`} style={{ background: color }} />
      {children}
    </span>
  );
}

function DecisionBtn({ color, onClick, children, sub, title, primary }: { color: string; onClick: () => void; children: React.ReactNode; sub: string; title?: string; primary?: boolean }) {
  // DISPATCH jako akcja główna: wypełniony; pozostałe tylko obrys
  return (
    <button
      onClick={onClick}
      title={title}
      className={`rounded-xl border px-2 py-2 text-center transition ${primary ? "shadow-lg shadow-red-950/50 hover:brightness-110" : "bg-transparent hover:bg-white/[0.06]"}`}
      style={primary ? { borderColor: color, background: color } : { borderColor: color + "66" }}
    >
      <div className="text-[12.5px] font-semibold tracking-wide" style={{ color: primary ? "#fff" : color }}>{children}</div>
      <div className={`text-[11px] ${primary ? "text-red-50/90" : "text-slate-400"}`}>{sub}</div>
    </button>
  );
}

