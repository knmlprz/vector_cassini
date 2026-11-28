"use client";

import { createContext, useContext } from "react";
import type { Snapshot } from "@/lib/data/snapshot";

export const SnapshotContext = createContext<Snapshot | null>(null);

export function useSnapshot(): Snapshot {
  const s = useContext(SnapshotContext);
  if (!s) throw new Error("useSnapshot() poza <SnapshotContext.Provider>");
  return s;
}
