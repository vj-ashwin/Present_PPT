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
  // firebase-admin pulls in CommonJS jwks-rsa, which calls require("jose"). Keep
  // this chain external so Turbopack does not rename/bundle the ESM entry.
  serverExternalPackages: [
    "pdf-parse",
    "pdfjs-dist",
    "firebase-admin",
    "jose",
    "jwks-rsa",
  ],
};

export default nextConfig;