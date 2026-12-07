import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // AGENTS.md is maintained by hand; do not append generated rules or upgrade notes.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  // pdf-parse loads a pdf.js worker beside its own module; bundling it into a
  // Turbopack server chunk breaks that relative worker lookup.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
};

export default nextConfig;