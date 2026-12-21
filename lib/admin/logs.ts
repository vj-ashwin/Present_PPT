import "server-only";

import { Timestamp } from "firebase-admin/firestore";
import {
  safeLogCode,
  type ActivityEvent,
  type ActivityOutcome,
} from "@/lib/admin/policy";
import { getAdminSettings } from "@/lib/admin/settings";
import { getAdminDb } from "@/lib/firebase/admin";

export interface ActivityInput {
  uid: string | null;
  event: ActivityEvent;
  outcome: ActivityOutcome;
  /** Quota action, e.g. "ppt" or "source". */
  action?: string;
  tier?: string;
  provider?: string;
  model?: string;
  durationMs?: number;
  errorCode?: unknown;
  projectId?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Best-effort activity log. Stores short codes and ids only: never content,
 * prompts, tokens or keys. A failed write must never fail the user's request.
 */
export async function logActivity(input: ActivityInput): Promise<void> {
  try {
    const settings = await getAdminSettings();
    const now = Date.now();
    await getAdminDb()
      .collection("activity_logs")
      .add({
        uid: input.uid,
        event: input.event,
        outcome: input.outcome,
        action: safeLogCode(input.action),
        tier: safeLogCode(input.tier),
        provider: safeLogCode(input.provider),
        model: safeLogCode(input.model),
        durationMs:
          typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
            ? Math.round(input.durationMs)
            : null,
        errorCode: safeLogCode(input.errorCode),
        projectId: safeLogCode(input.projectId),
        createdAt: Timestamp.fromMillis(now),
        expiresAt: Timestamp.fromMillis(now + settings.logRetentionDays * DAY_MS),
      });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "activity_log_failed",
        message: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

const PURGE_BATCH = 200;

/**
 * Spark has no Firestore TTL (the policy API needs billing), so expired logs
 * are removed here, a bounded batch at a time, whenever an admin opens the
 * overview.
 */
export async function purgeExpiredLogs(): Promise<void> {
  try {
    const db = getAdminDb();
    const expired = await db
      .collection("activity_logs")
      .where("expiresAt", "<=", Timestamp.now())
      .limit(PURGE_BATCH)
      .get();
    if (expired.empty) return;
    const batch = db.batch();
    expired.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "activity_log_purge_failed",
        message: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}
