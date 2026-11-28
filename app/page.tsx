"use client";

import dynamic from "next/dynamic";

const Root = dynamic(() => import("@/components/Root"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 grid place-items-center bg-[#070b11] font-mono text-xs tracking-[0.2em] text-slate-500">
      V.E.C.T.O.R. · ŁADOWANIE MAPY
    </div>
  ),
});

export default function Page() {
  return <Root />;
}
