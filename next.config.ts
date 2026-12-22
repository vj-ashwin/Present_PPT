import type { NextConfig } from "next";
import { unpublishedRewrites } from "./lib/public/routing";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // The dev-only route badge overlaps the workspace panes.
  devIndicators: false,
  partialPrefetching: true,
  // Production only: the list is fixed at build time, and in development a
  // newly published guide must show up without restarting the server.
  async rewrites() {
    return {
      beforeFiles: process.env.NODE_ENV === "production" ? unpublishedRewrites() : [],
      afterFiles: [],
      fallback: [],
    };
  },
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
  // pdf.js loads its worker with a runtime-computed dynamic import, which NFT
  // cannot discover from static analysis. Include the worker builds in the
  // sources route's serverless trace so Vercel ships them in the bundle.
  // Use `*` for the dynamic project segment: tracing globs treat
  // `[projectId]` as a character class instead of a literal route segment.
  outputFileTracingIncludes: {
    // Guide and gallery pages read these files if they render on the server.
    "/guides/**": ["./content/guides/**/*"],
    "/gallery/**": ["./content/gallery/**/*"],
    "/sitemap.xml": ["./content/**/*"],
    "/api/projects/*/sources": [
      "./node_modules/pdfjs-dist/legacy/build/**/*",
      "./node_modules/pdfjs-dist/build/**/*",
    ],
  },
};

export default nextConfig;