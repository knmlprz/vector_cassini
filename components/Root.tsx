"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadSnapshot, type Snapshot } from "@/lib/data/snapshot";
import { DEFAULT_WORKSPACE, parseWorkspace, scopeSnapshot, workspaceById } from "@/lib/workspace";
import App from "./App";
import { SnapshotContext, WorkspaceContext } from "./SnapshotContext";

/** Wczytuje snapshot z public/data/ i dopiero wtedy montuje aplikację. */
export default function Root() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wsId, setWsId] = useState(() => parseWorkspace(window.location.search));
  const ws = workspaceById(wsId);
  const scoped = useMemo(() => (snap ? scopeSnapshot(snap, ws) : null), [snap, ws]);
  // zmiana przestrzeni: nowy link (tylko ws i tryb), aplikacja montuje się od nowa na zawężonym snapshocie
  const setWs = useCallback((id: string) => {
    const q = new URLSearchParams();
    if (id !== DEFAULT_WORKSPACE) q.set("ws", id);
    if (new URLSearchParams(window.location.search).get("mode") === "forensics") q.set("mode", "forensics");
    const s = q.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${s ? `?${s}` : ""}${window.location.hash}`);
    setWsId(id);
  }, []);
  const wsCtx = useMemo(() => ({ ws, setWs }), [ws, setWs]);
  useEffect(() => {
    let alive = true;
    loadSnapshot()
      .then((s) => alive && setSnap(s))
      .catch((e: unknown) => {
        console.error("[snapshot]", e);
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  if (error)
    return (
      <div className="fixed inset-0 grid place-items-center bg-[#070b11] px-6 text-center">
        <div>
          <div className="font-mono text-xs tracking-[0.2em] text-red-300">V.E.C.T.O.R. · FAILED TO LOAD DATA</div>
          <div className="mt-3 font-mono text-[12px] text-slate-400">{error}</div>
          <div className="mt-2 text-[12px] text-slate-500">
            Generate data: <code className="text-slate-300">npm run data:mock</code>
          </div>
        </div>
      </div>
    );
  if (!snap || !scoped)
    return (
      <div className="fixed inset-0 grid place-items-center bg-[#070b11] font-mono text-xs tracking-[0.2em] text-slate-500">
        V.E.C.T.O.R. · LOADING SNAPSHOT
      </div>
    );
  return (
    <WorkspaceContext.Provider value={wsCtx}>
      <SnapshotContext.Provider value={scoped}>
        <App key={ws.id} />
      </SnapshotContext.Provider>
    </WorkspaceContext.Provider>
  );
}
