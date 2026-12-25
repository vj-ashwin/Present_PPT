import type { NextConfig } from "next";
import { unpublishedRewrites } from "./lib/public/routing";

const BASE_CSP = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

// Set only by the signed-in browser tests, which run against local emulators.
const EMULATOR_ORIGINS = [
  process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST,
  process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST,
]
  .filter(Boolean)
  .map((host) => `http://${host}`);

// Scripts keep 'unsafe-inline': pages are prerendered, so a per-request nonce
// cannot be added to the inline scripts Next.js writes.
const FULL_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://apis.google.com https://media.ethicalads.io",
  "style-src 'self' 'unsafe-inline' https://media.ethicalads.io",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  [
    "connect-src 'self' https://*.googleapis.com https://*.supabase.co https://server.ethicalads.io",
    ...EMULATOR_ORIGINS,
  ].join(" "),
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  "worker-src 'self' blob:",
  "form-action 'self'",
  BASE_CSP,
].join("; ");

// The development server needs eval and a websocket. AdSense loads scripts from
// hosts it does not list, so turning it on returns the policy to report-only.
const PRODUCTION = process.env.NODE_ENV === "production";
const ENFORCE_FULL_CSP =
  PRODUCTION && !process.env.NEXT_PUBLIC_ADSENSE_ACCOUNT?.trim();

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  {
    key: "Content-Security-Policy",
    value: ENFORCE_FULL_CSP ? FULL_CSP : BASE_CSP,
  },
  ...(PRODUCTION && !ENFORCE_FULL_CSP
    ? [{ key: "Content-Security-Policy-Report-Only", value: FULL_CSP }]
    : []),
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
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
    "/": ["./content/**/*"],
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