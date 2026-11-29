"use client";

/**
 * Dowód z Sentinel-1 w UI: wycinek obrazu radarowego (echo + pozycja AIS w chwili zdjęcia),
 * sekcja na karcie statku i panel karty dark vessel. Dane gotowe z pipeline'u (lib/data/sar.ts);
 * poziom dowodu nigdy nie zmienia Cable Risk Score.
 */
import type { DarkCard, SarChip, VesselSar } from "@/lib/data/sar";
import { fmtLat, fmtLon } from "@/lib/geo";
import type { Snapshot } from "@/lib/data/snapshot";
import { DARK_CAVEAT, SAR_CHIP_CAPTION, SAR_ECHO_COLOR, SAR_SECTION_LABEL, SEABED_KIND_LABEL, satLabel } from "@/lib/labels";
import { fmtDayMonth, fmtUTC } from "@/lib/time";
import { useSnapshot } from "./SnapshotContext";

const SCALE = 2;

/** Wycinek w skali 2× (piksele bez wygładzania), z pierścieniem echa, krzyżem AIS, strzałką północy i podziałką. */
export function RadarChip({ chip, alt }: { chip: SarChip; alt: string }) {
  const w = chip.sizePx * SCALE;
  const [ex, ey] = chip.echoPx.map((v) => v * SCALE);
  const ais = chip.aisPx?.map((v) => v * SCALE);
  const inFrame = ais && ais[0] >= 0 && ais[1] >= 0 && ais[0] <= w && ais[1] <= w;
  const barPx = (500 / chip.pixelM) * SCALE;
  return (
    <figure className="relative mx-auto overflow-hidden rounded-lg border border-white/10 bg-black" style={{ width: w, height: w }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- statyczny eksport, plik z public/data */}
      <img src={chip.src} alt={alt} width={w} height={w} style={{ imageRendering: "pixelated", width: w, height: w }} />
      <svg className="pointer-events-none absolute inset-0" width={w} height={w} viewBox={`0 0 ${w} ${w}`}>
        <circle cx={ex} cy={ey} r={14} fill="none" stroke={SAR_ECHO_COLOR.dark} strokeWidth={1.6} strokeDasharray={ais ? "3 3" : undefined} />
        {ais && inFrame && (
          <g stroke={SAR_ECHO_COLOR.matched} strokeWidth={2}>
            <line x1={ais[0] - 8} y1={ais[1]} x2={ais[0] + 8} y2={ais[1]} />
            <line x1={ais[0]} y1={ais[1] - 8} x2={ais[0]} y2={ais[1] + 8} />
          </g>
        )}
        <g transform={`translate(${w - 18},18) rotate(${chip.northDeg})`}>
          <path d="M0,-11 L5,5 L0,2 L-5,5 Z" fill="#e2e8f0" stroke="#0a1018" strokeWidth={1} />
        </g>
        <text x={w - 18} y={40} fill="#e2e8f0" fontSize={10} textAnchor="middle" fontFamily="monospace">N</text>
        <g transform={`translate(8,${w - 10})`}>
          <line x1={0} y1={0} x2={barPx} y2={0} stroke="#e2e8f0" strokeWidth={2} />
          <text x={barPx / 2} y={-4} fill="#e2e8f0" fontSize={10} textAnchor="middle" fontFamily="monospace">500 m</text>
        </g>
      </svg>
    </figure>
  );
}

/** Nazwa obiektu z rejestru albo linii z cables.geojson; linia bez nazwy = rodzaj + źródło. */
export function assetLabel(snap: Snapshot, id: string): string {
  const a = snap.assetById[id] ?? snap.assets.find((x) => x.lineIds.includes(id));
  if (a) return a.name;
  const l = snap.seabed.lines.find((x) => x.id === id);
  if (!l) return id;
  const kind = l.kind === "pipeline" && l.medium ? `${l.medium} pipeline` : SEABED_KIND_LABEL[l.kind];
  return l.name ?? `${kind} (${l.source.split(/[ ,(:]/)[0]}, unnamed)`;
}

const when = (t: number) => `${fmtDayMonth(t)} ${fmtUTC(t, false)} UTC`;

/** Sekcja na karcie statku: echo Sentinel-1 dopasowane do AIS. */
export function VesselSarSection({ sar, name }: { sar: VesselSar; name: string }) {
  const confirmed = sar.tier === "sar_confirmed";
  return (
    <section className="px-5 pt-5">
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <h3 className="section-title shrink-0">{SAR_SECTION_LABEL}</h3>
        <span className="truncate font-mono text-[11px] text-slate-400">{satLabel(sar.platform)} · {when(sar.t)}</span>
      </div>
      {sar.chip && <RadarChip chip={sar.chip} alt={`Sentinel-1 radar echo of ${name}`} />}
      <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2 text-[12px]">
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">Echo ↔ AIS</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-slate-100">{sar.offsetM} m</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">Echo length</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-slate-100" title="Rough pixel extent: blur and side lobes inflate it by tens of metres or more">
            {sar.echo ? `~${sar.echo.lengthM} m` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wider text-slate-400">AIS report</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-slate-100" title="Time from the acquisition to the nearest AIS report used for the position">
            {sar.aisAt ? `±${Math.round(sar.aisAt.dtToReportS / 60)} min` : "—"}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-[11.5px] leading-snug text-slate-400">
        {confirmed
          ? "The radar saw a vessel-sized echo where this vessel's AIS said it was. This confirms the AIS position at that moment; it does not identify the vessel."
          : "Echo offset from the AIS position beyond the matching tolerance: position-integrity check, needs manual review."}{" "}
        {SAR_CHIP_CAPTION}
      </p>
    </section>
  );
}

/** Panel karty dark vessel (prawa kolumna, zamiast karty statku). */
export function DarkCardPanel({ card, onClose }: { card: DarkCard; onClose: () => void }) {
  const snap = useSnapshot();
  const assetName = assetLabel(snap, card.assetId);
  const scene = snap.sar?.scenes.find((s) => s.id === card.sceneId);
  const weak = card.peakDb < 0;
  return (
    <aside className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0a1018]/92 shadow-2xl shadow-black/60 backdrop-blur-md">
      <header className="relative border-b border-white/[0.07] px-5 pb-4 pt-4">
        <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white">
          <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.8"><path d="M2 2l10 10M12 2L2 12" /></svg>
        </button>
        <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-slate-400">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: SAR_ECHO_COLOR.dark }} />
          Radar echo · no AIS
        </div>
        <h2 className="mt-1 pr-8 text-[20px] font-semibold tracking-tight text-white">Dark vessel candidate</h2>
        <div className="mt-1 font-mono text-[11.5px] text-slate-300">
          {fmtLat(card.lat)} {fmtLon(card.lon)} · {satLabel(scene?.platform)} · {when(card.t)}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-200">Review required</span>
          {weak && (
            <span className="inline-flex items-center rounded-full border border-slate-400/40 px-2 py-0.5 text-[11px] font-medium text-slate-300" title="Peak below 0 dB: small craft, structure or clutter more likely than a large hull">
              Weak echo
            </span>
          )}
        </div>
      </header>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-5">
        <section className="px-5 pt-5">
          {card.chip && <RadarChip chip={card.chip} alt="Sentinel-1 radar echo without AIS" />}
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px]">
            <Item label="Near asset">{assetName}</Item>
            <Item label="Distance to asset" mono>{card.assetDistanceM} m</Item>
            <Item label="Nearest AIS at acquisition" mono>{card.nearestAisM != null ? `${(card.nearestAisM / 1000).toFixed(1)} km` : "none in scene"}</Item>
            <Item label="Echo length / peak" mono>~{card.lengthM} m · {card.peakDb.toFixed(1)} dB</Item>
          </dl>
          <p className="mt-3 text-[11.5px] leading-snug text-slate-400">
            No AIS position within the matching tolerance at the acquisition time, and no vessel with an uncertain AIS position could have reached it.
            {scene?.explainedFraction != null && ` In this scene AIS explains ${Math.round(scene.explainedFraction * 100)}% of the echoes.`}
          </p>
          <p className="mt-2 rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-[11.5px] leading-snug text-amber-100/90">{DARK_CAVEAT}</p>
          <p className="mt-2 text-[11px] leading-snug text-slate-500">{SAR_CHIP_CAPTION} Contains modified Copernicus Sentinel data 2026.</p>
        </section>
      </div>
    </aside>
  );
}

function Item({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-slate-100 ${mono ? "font-mono tabular-nums" : ""}`}>{children}</dd>
    </div>
  );
}
