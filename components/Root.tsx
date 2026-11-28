"use client";

import { useEffect, useState } from "react";
import { loadSnapshot, type Snapshot } from "@/lib/data/snapshot";
import App from "./App";
import { SnapshotContext } from "./SnapshotContext";

/** Wczytuje snapshot z public/data/ i dopiero wtedy montuje aplikację. */
export default function Root() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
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
          <div className="font-mono text-xs tracking-[0.2em] text-red-300">V.E.C.T.O.R. · NIE UDAŁO SIĘ WCZYTAĆ DANYCH</div>
          <div className="mt-3 font-mono text-[12px] text-slate-400">{error}</div>
          <div className="mt-2 text-[12px] text-slate-500">
            Wygeneruj dane: <code className="text-slate-300">npm run data:mock</code>
          </div>
        </div>
      </div>
    );
  if (!snap)
    return (
      <div className="fixed inset-0 grid place-items-center bg-[#070b11] font-mono text-xs tracking-[0.2em] text-slate-500">
        V.E.C.T.O.R. · WCZYTYWANIE SNAPSHOTU
      </div>
    );
  return (
    <SnapshotContext.Provider value={snap}>
      <App />
    </SnapshotContext.Provider>
  );
}
