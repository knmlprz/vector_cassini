import type { Metadata, Viewport } from "next";
import "leaflet/dist/leaflet.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "V.E.C.T.O.R. Maritime",
  description: "Monitoring infrastruktury podmorskiej Bałtyku — AIS + Sentinel-1",
};

export const viewport: Viewport = {
  themeColor: "#070b11",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pl">
      <body>{children}</body>
    </html>
  );
}
