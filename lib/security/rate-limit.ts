import "server-only";

import type { NextRequest } from "next/server";
import { ApiError } from "@/lib/firebase/api-auth";

interface Window {
  count: number;
  resetAt: number;
}

const MAX_KEYS = 5_000;
const windows = new Map<string, Window>();

/**
 * Fixed-window limiter held in memory, so it costs no Firestore reads. Each
 * server instance counts separately: it stops bursts and loops, while the daily
 * quota remains the exact limit.
 */
export function isRateLimited(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const current = windows.get(key);
  if (!current || current.resetAt <= now) {
    if (windows.size >= MAX_KEYS) {
      for (const [name, entry] of windows) {
        if (entry.resetAt <= now) windows.delete(name);
      }
      const oldest = windows.keys().next().value;
      if (windows.size >= MAX_KEYS && oldest !== undefined) windows.delete(oldest);
    }
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  current.count += 1;
  return current.count > limit;
}

const MINUTE_MS = 60_000;

export const RATE_LIMITS = {
  createProject: 10,
  export: 5,
  imageSearch: 30,
  storeImage: 40,
  testKey: 6,
  saveKey: 6,
  imageProxy: 240,
} as const;

export function enforceRateLimit(
  action: keyof typeof RATE_LIMITS,
  uid: string,
): void {
  if (isRateLimited(`${action}:${uid}`, RATE_LIMITS[action], MINUTE_MS)) {
    throw new ApiError(
      "Too many requests in a short time. Wait a minute and try again.",
      429,
    );
  }
}

/** Vercel sets x-forwarded-for itself, so the first entry is the client. */
export function clientIp(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  );
}
