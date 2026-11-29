"use client";

import { createContext, useContext } from "react";
import type { Snapshot } from "@/lib/data/snapshot";

export const SnapshotContext = createContext<Snapshot | null>(null);

export function useSnapshot(): Snapshot {
  const s = useContext(SnapshotContext);
  if (!s) throw new Error("useSnapshot() poza <SnapshotContext.Provider>");
  return s;
}

/** Bieżąca przestrzeń robocza klienta i jej zmiana (Root przemontowuje aplikację z zawężonym snapshotem). */
export interface WorkspaceCtx {
  ws: import("@/lib/workspace").Workspace;
  setWs: (id: string) => void;
}
export const WorkspaceContext = createContext<WorkspaceCtx | null>(null);

export function useWorkspace(): WorkspaceCtx {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error("useWorkspace() poza <WorkspaceContext.Provider>");
  return w;
}
