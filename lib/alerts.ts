import type { Seabed } from "./data/seabed";
import { INCIDENT_LABEL } from "./labels";
import { fmtAgo, fmtDur } from "./time";
import type { Asset, ScoredEpisode, Vessel } from "./types";

/**
 * Podpis i atrybuty alertu na liście Triage. Czysta funkcja nad danymi z pipeline'u:
 * niczego nie przelicza w wyniku, tylko opisuje, skąd się wziął.
 */

export type InfraKind = "power" | "telecom" | "gas" | "other";

export interface AlertInfo {
  /** Jednozdaniowy powód alertu („65 m from BCS North · 34 min in buffer”). */
  reason: string;
  /** Typ infrastruktury, której dotyczy alert (z epizodu albo incydentu); null = nieznany. */
  kind: InfraKind | null;
  /** Najbliższe podejście w metrach (do sortowania); null = brak w pliku. */
  minDistM: number | null;
  /** Chwila ostatniej aktywności (koniec epizodu / incydentu, ms); null = brak. */
  lastT: number | null;
  /** Żadna cecha zachowania nie jest policzona: wynik stoi na sufit ustalony przez neutralne 0.5. */
  behaviourMissing: boolean;
  /** Ile cech zachowania (z 4) ma dane; 0 = alert wyłącznie z położenia. */
  behaviourCount: number;
  /**
   * Wynik stoi na suficie all_null_score_cap (zamrożony config v1.1): bez zachowania sama geometria
   * nie może dać „high”, więc wiele statków ma identyczne high − 10^-decimals (np. 0.6999).
   * Tylko opis: wynik się nie zmienia.
   */
  capped: boolean;
}

/** Sufit wyniku dla alertów bez policzonego zachowania; null = config go nie przewiduje (np. v1.0). */
export function behaviourCap(cfg: { thresholds: { high: number }; behavior?: { all_null_score_cap?: string }; output?: { decimals?: number } }): number | null {
  if (cfg.behavior?.all_null_score_cap !== "below_high") return null;
  const dec = cfg.output?.decimals ?? 4;
  return +(cfg.thresholds.high - 10 ** -dec).toFixed(dec);
}

type SeabedLookup = Pick<Seabed, "assets" | "assetById" | "lines">;

/** Nazwa i typ obiektu dla id z epizodu (id z rejestru albo id linii z cables.geojson). */
export function resolveAsset(id: string, sb: SeabedLookup): { name: string; kind: InfraKind } | null {
  const a = sb.assetById[id] ?? sb.assets.find((x) => x.lineIds.includes(id));
  if (a) return { name: a.name, kind: a.kind };
  const l = sb.lines.find((x) => x.id === id);
  if (!l) return null;
  const kind: InfraKind = l.kind === "pipeline" ? "gas" : l.kind === "cable" ? "other" : l.kind;
  return { name: l.name ?? "unnamed line", kind };
}

const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

/**
 * `focus`: wybrany chroniony obiekt. Podpis opisuje wtedy epizod lub incydent na nim,
 * a nie najmocniejszy epizod statku gdziekolwiek indziej.
 */
export function alertInfo(s: Vessel, sb: SeabedLookup, snapT: number, focus?: Pick<Asset, "id" | "lineIds"> | null, cap: number | null = null): AlertInfo {
  const onFocus = (id: string) => !focus || id === focus.id || focus.lineIds.includes(id);
  const ep: ScoredEpisode | undefined = s.episodes.find((e) => onFocus(e.assetId)) ?? s.episodes[0];
  const inc = s.incidents.find((i) => i.assetIds.some(onFocus)) ?? s.incidents[0];
  const behaviourCount = Object.values(s.risk.features).filter((b) => b !== "missing").length;
  const behaviourMissing = behaviourCount === 0;
  const incAsset = inc?.assetIds.map((id) => resolveAsset(id, sb)).find(Boolean) ?? null;
  const epAsset = ep ? resolveAsset(ep.assetId, sb) : null;
  const kind = (epAsset ?? incAsset)?.kind ?? null;

  let reason: string;
  if (inc) {
    const when = inc.ongoing ? "ongoing" : fmtAgo(snapT - inc.end);
    reason = `${INCIDENT_LABEL[inc.type]}${incAsset ? ` · ${incAsset.name}` : ""} · ${when}`;
  } else if (ep) {
    const where = epAsset?.name ?? "a cable";
    const dist = ep.minDistM == null ? `Over ${where}` : ep.minDistM < 1 ? `Crossed ${where}` : `${fmtDist(ep.minDistM)} from ${where}`;
    reason = `${dist} · ${fmtDur(ep.end - ep.start)} in buffer`;
  } else {
    // bez epizodu i incydentu: pierwsze zdanie uzasadnienia z pipeline'u
    reason = s.risk.reasons[0] ?? "No reason in file";
  }
  return {
    reason,
    kind,
    minDistM: ep?.minDistM ?? null,
    lastT: inc ? (inc.ongoing ? snapT : inc.end) : ep ? ep.end : null,
    behaviourMissing,
    behaviourCount,
    // dokładna równość z wartością z pliku (ta sama liczba miejsc po przecinku); 1e-9 tylko na błąd zmiennoprzecinkowy
    capped: behaviourMissing && cap != null && Math.abs(s.risk.score - cap) < 1e-9,
  };
}

/**
 * Kolor wyniku na ciągłej skali od progu alertu do 1: żółty → pomarańczowy → czerwony.
 * Poniżej progu alertu szary. Progi z scoring_config.json, skala tylko wizualna.
 */
export function riskColor(score: number, th: { alert: number; high: number }): string {
  if (score < th.alert) return "#64748b";
  const stops: [number, [number, number, number]][] = [
    [th.alert, [234, 179, 8]],
    [th.high, [249, 115, 22]],
    [Math.min(1, th.high + (1 - th.high) * 0.6), [239, 68, 68]],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i];
    const [a, ca] = stops[i - 1];
    if (score <= b || i === stops.length - 1) {
      const f = Math.max(0, Math.min(1, (score - a) / (b - a)));
      const c = ca.map((x, k) => Math.round(x + (cb[k] - x) * f));
      return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return "#ef4444";
}
