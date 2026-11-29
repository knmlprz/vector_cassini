import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Statyczny eksport (folder out/): ten sam build działa na Vercelu i z dowolnego serwera plików
  // w sieci klienta, bez Node.js i bez backendu. Offline: `npm run build:offline` (NEXT_PUBLIC_OFFLINE=1).
  output: "export",
  // /limitations → out/limitations/index.html: działa na każdym serwerze plików (python -m http.server, dysk klienta), nie tylko na Vercelu.
  trailingSlash: true,
};

export default nextConfig;
