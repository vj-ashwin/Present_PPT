import "server-only";

import {
  DEFAULT_LOG_RETENTION_DAYS,
  clampRetentionDays,
  type LimitAction,
} from "@/lib/admin/policy";
import { getAdminDb } from "@/lib/firebase/admin";

export interface AdminSettings {
  logRetentionDays: number;
  pauseFreeGeneration: boolean;
  maintenanceMessage: string | null;
  /** Runtime free-tier daily limits; unset falls back to the env defaults. */
  limits: Partial<Record<LimitAction, number>>;
  /** Runtime global daily AI-call cap; null falls back to the env default. */
  globalDailyCap: number | null;
  denylist: string[];
}

function readLimits(value: unknown): Partial<Record<LimitAction, number>> {
  const out: Partial<Record<LimitAction, number>> = {};
  if (!value || typeof value !== "object") return out;
  for (const key of ["ppt", "outline", "source", "regen"] as const) {
    const n = (value as Record<string, unknown>)[key];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[key] = Math.floor(n);
  }
  return out;
}

const CACHE_MS = 5_000;
let cache: { at: number; value: AdminSettings } | null = null;

const DEFAULTS: AdminSettings = {
  logRetentionDays: DEFAULT_LOG_RETENTION_DAYS,
  pauseFreeGeneration: false,
  maintenanceMessage: null,
  limits: {},
  globalDailyCap: null,
  denylist: [],
};

export async function getAdminSettings(): Promise<AdminSettings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let value = DEFAULTS;
  try {
    const snapshot = await getAdminDb()
      .collection("admin_settings")
      .doc("global")
      .get();
    const data = snapshot.data() ?? {};
    value = {
      logRetentionDays: clampRetentionDays(
        data.logRetentionDays ?? DEFAULT_LOG_RETENTION_DAYS,
      ),
      pauseFreeGeneration: data.pauseFreeGeneration === true,
      maintenanceMessage:
        typeof data.maintenanceMessage === "string" && data.maintenanceMessage.trim()
          ? data.maintenanceMessage.trim().slice(0, 300)
          : null,
      limits: readLimits(data.limits),
      globalDailyCap:
        typeof data.globalDailyCap === "number" && data.globalDailyCap >= 0
          ? Math.floor(data.globalDailyCap)
          : null,
      denylist: Array.isArray(data.denylist)
        ? data.denylist.filter((v): v is string => typeof v === "string").slice(0, 200)
        : [],
    };
  } catch {
    // A settings read failure must never stop users; fall back to defaults.
  }
  cache = { at: Date.now(), value };
  return value;
}

export function invalidateAdminSettings(): void {
  cache = null;
}
