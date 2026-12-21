import "server-only";

import {
  DEFAULT_LOG_RETENTION_DAYS,
  clampRetentionDays,
} from "@/lib/admin/policy";
import { getAdminDb } from "@/lib/firebase/admin";

export interface AdminSettings {
  logRetentionDays: number;
  pauseFreeGeneration: boolean;
  maintenanceMessage: string | null;
}

const CACHE_MS = 30_000;
let cache: { at: number; value: AdminSettings } | null = null;

const DEFAULTS: AdminSettings = {
  logRetentionDays: DEFAULT_LOG_RETENTION_DAYS,
  pauseFreeGeneration: false,
  maintenanceMessage: null,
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
