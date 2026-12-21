import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import {
  DAILY_AI_CALLS_PER_USER,
  DAILY_OUTLINE_LIMIT,
  DAILY_PPT_LIMIT,
  DAILY_SLIDE_REGENERATIONS,
  DAILY_SOURCE_LIMIT,
  GLOBAL_DAILY_AI_CALL_CAP,
  LIMIT_RESET_ZONE,
  QUOTA_LABELS,
} from "@/config/limits";
import { FREE_LIMIT_ZERO_MESSAGE } from "@/config/limit-copy";
import { isAdminEmail } from "@/config/admins";
import { getAdminDb } from "@/lib/firebase/admin";
import { hasByokKey } from "@/lib/auth/byok";
import { assertUserAllowed, getAdminUserDoc, isUserBlockedError } from "@/lib/admin/access";
import { logActivity } from "@/lib/admin/logs";
import { getAdminSettings, type AdminSettings } from "@/lib/admin/settings";
import { effectiveLimit, type AdminUserDoc } from "@/lib/admin/policy";

export type QuotaAction = "ppt" | "outline" | "source" | "regen" | "aiCall";

export interface UsageCounts {
  pptCount: number;
  outlineCount: number;
  sourceCount: number;
  regenCount: number;
  aiCalls: number;
}

export interface QuotaStatus {
  uid: string;
  date: string;
  role: "Admin" | "BYOK" | "Free Tier";
  isAdmin: boolean;
  hasOwnKey: boolean;
  usage: UsageCounts;
  remaining: UsageCounts;
  limits: UsageCounts;
  resetZone: typeof LIMIT_RESET_ZONE;
}

export class QuotaExceededError extends Error {
  readonly code = "QUOTA_EXCEEDED";

  constructor(
    readonly action: QuotaAction,
    readonly messageText: string,
    readonly resetAt: string,
  ) {
    super(messageText);
    this.name = "QuotaExceededError";
  }
}

export class FreeLimitZeroError extends Error {
  readonly code = "FREE_LIMIT_ZERO";

  constructor(readonly action: QuotaAction) {
    super(FREE_LIMIT_ZERO_MESSAGE);
    this.name = "FreeLimitZeroError";
  }
}


export function istDateKey(now = new Date(), timeZone = LIMIT_RESET_ZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function nextIstMidnight(now = new Date(), timeZone = LIMIT_RESET_ZONE): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  const year = value("year");
  const month = value("month") - 1;
  const day = value("day");

  // IST is UTC+05:30. Find the next IST calendar day, then express 00:00 IST
  // directly as UTC. This avoids DST and elapsed-time rounding.
  const nextDayIst = new Date(Date.UTC(year, month, day + 1, 0, 0, 0));
  return new Date(nextDayIst.getTime() - 330 * 60_000);
}

export function verifiedAdminFromToken(token: DecodedIdToken): boolean {
  return (
    token.email_verified === true &&
    isAdminEmail(token.email)
  );
}

function limitForAction(action: QuotaAction, settings: AdminSettings): number {
  if (action === "aiCall") return DAILY_AI_CALLS_PER_USER;
  const runtime = settings.limits[action];
  if (typeof runtime === "number") return runtime;
  if (action === "ppt") return DAILY_PPT_LIMIT;
  if (action === "outline") return DAILY_OUTLINE_LIMIT;
  if (action === "source") return DAILY_SOURCE_LIMIT;
  return DAILY_SLIDE_REGENERATIONS;
}

/** Daily limit for this user: admin override and today's extra credits included. */
function userLimitForAction(
  action: QuotaAction,
  doc: AdminUserDoc | null,
  dateKey: string,
  settings: AdminSettings,
): number {
  const base = limitForAction(action, settings);
  if (action === "aiCall") return base;
  return effectiveLimit(base, action, doc, dateKey);
}

function countField(action: QuotaAction): keyof UsageCounts {
  if (action === "ppt") return "pptCount";
  if (action === "outline") return "outlineCount";
  if (action === "source") return "sourceCount";
  if (action === "regen") return "regenCount";
  return "aiCalls";
}

function countForUsage(usage: UsageCounts, action: QuotaAction): number {
  return usage[countField(action)];
}

function usageFromData(data: FirebaseFirestore.DocumentData | undefined): UsageCounts {
  return {
    pptCount: Number(data?.pptCount ?? 0) || 0,
    outlineCount: Number(data?.outlineCount ?? 0) || 0,
    sourceCount: Number(data?.sourceCount ?? 0) || 0,
    regenCount: Number(data?.regenCount ?? 0) || 0,
    aiCalls: Number(data?.aiCalls ?? 0) || 0,
  };
}

export async function getQuotaStatus(
  uid: string,
  token: DecodedIdToken,
  now = new Date(),
): Promise<QuotaStatus> {
  const date = istDateKey(now);
  const snapshot = await getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("usage")
    .doc(date)
    .get();
  const usage = usageFromData(snapshot.data());
  const isAdmin = verifiedAdminFromToken(token);
  const isByok = !isAdmin && await hasByokKey(uid);
  const adminDoc = isAdmin || isByok ? null : await getAdminUserDoc(uid);
  const settings = await getAdminSettings();

  const limits: UsageCounts = {
    pptCount: userLimitForAction("ppt", adminDoc, date, settings),
    outlineCount: userLimitForAction("outline", adminDoc, date, settings),
    sourceCount: userLimitForAction("source", adminDoc, date, settings),
    regenCount: userLimitForAction("regen", adminDoc, date, settings),
    aiCalls: DAILY_AI_CALLS_PER_USER,
  };

  const left = (limit: number, used: number) =>
    isAdmin || isByok ? -1 : Math.max(0, limit - used);
  const remaining = {
    pptCount: left(limits.pptCount, usage.pptCount),
    outlineCount: left(limits.outlineCount, usage.outlineCount),
    sourceCount: left(limits.sourceCount, usage.sourceCount),
    regenCount: left(limits.regenCount, usage.regenCount),
    aiCalls: left(limits.aiCalls, usage.aiCalls),
  };

  return {
    uid,
    date,
    role: isAdmin ? "Admin" : isByok ? "BYOK" : "Free Tier",
    isAdmin,
    hasOwnKey: isByok,
    usage,
    remaining,
    limits,
    resetZone: LIMIT_RESET_ZONE,
  };
}

/**
 * Checks only whether an action is enabled for this user without consuming or
 * touching quota. Split file uploads reserve once at init, so later parts use
 * this to honour a zero-limit shutdown before any adapter or embedding call.
 */
export async function assertFreeActionEnabled(
  uid: string,
  token: DecodedIdToken,
  action: QuotaAction,
): Promise<void> {
  const isAdmin = verifiedAdminFromToken(token);
  const hasOwnKey = !isAdmin && (await hasByokKey(uid));
  await assertUserAllowed(uid, { isAdmin, hasOwnKey, email: token.email });
  if (isAdmin || hasOwnKey) return;
  const doc = await getAdminUserDoc(uid);
  const settings = await getAdminSettings();
  if (userLimitForAction(action, doc, istDateKey(), settings) <= 0) {
    throw new FreeLimitZeroError(action);
  }
}

/**
 * Atomically reserves one quota unit and increments both canonical and legacy
 * usage mirrors. Admins record usage but bypass every limit.
 */
export async function reserveQuota(
  uid: string,
  token: DecodedIdToken,
  action: QuotaAction,
  now = new Date(),
): Promise<{ usage: UsageCounts; status: "reserved" | "bypassed" }> {
  const isAdmin = verifiedAdminFromToken(token);
  const isByok = !isAdmin && await hasByokKey(uid);

  // Block, own-key-only and pause rules run before any reservation or provider
  // call. Admins are exempt, so they can not lock themselves out.
  try {
    await assertUserAllowed(uid, { isAdmin, hasOwnKey: isByok, email: token.email });
  } catch (error) {
    if (isUserBlockedError(error)) {
      void logActivity({
        uid,
        event: "action_blocked",
        outcome: "blocked",
        action,
        errorCode: error.code,
      });
    }
    throw error;
  }

  const date = istDateKey(now);

  if (isAdmin || isByok) {
    await recordBypassedUsage(uid, action, date);
    void logActivity({ uid, event: "action_started", outcome: "ok", action, tier: isAdmin ? "admin" : "own" });
    return { usage: usageFromData(undefined), status: "bypassed" };
  }

  const adminDoc = await getAdminUserDoc(uid);
  const settings = await getAdminSettings();
  const limit = userLimitForAction(action, adminDoc, date, settings);
  const globalCap = settings.globalDailyCap ?? GLOBAL_DAILY_AI_CALL_CAP;

  // A limit of 0 disables the action for this user entirely. Throw before
  // touching Firestore or letting any route reach a provider call.
  if (limit <= 0) {
    void logActivity({ uid, event: "action_blocked", outcome: "blocked", action, errorCode: "FREE_LIMIT_ZERO" });
    throw new FreeLimitZeroError(action);
  }

  const db = getAdminDb();
  const nestedRef = db.collection("users").doc(uid).collection("usage").doc(date);
  const field = countField(action);
  const legacyRef = db.collection("usage").doc(`${uid}_${date}`);
  const globalRef = db.collection("usage_global").doc(date);
  const resetAt = nextIstMidnight(now).toISOString();

  const usage = await db.runTransaction(async (transaction) => {
    const [nestedSnapshot, legacySnapshot, globalSnapshot] = await Promise.all([
      transaction.get(nestedRef),
      transaction.get(legacyRef),
      action === "aiCall" ? transaction.get(globalRef) : Promise.resolve(undefined),
    ]);

    const current = usageFromData(nestedSnapshot.data());

    if (!isAdmin && !isByok) {
      const count = countForUsage(current, action);
      if (count >= limit) {
        void logActivity({ uid, event: "action_blocked", outcome: "blocked", action, errorCode: "QUOTA_EXCEEDED" });
        throw new QuotaExceededError(
          action,
          `Daily ${QUOTA_LABELS[action]} limit reached. Resets at midnight IST. Add your own API key for no daily limit.`,
          resetAt,
        );
      }

      if (action === "aiCall" && globalCap > 0) {
        const globalCalls = Number(globalSnapshot?.data()?.aiCalls ?? 0) || 0;
        if (globalCalls >= globalCap) {
          throw new QuotaExceededError(
            action,
            "Daily capacity reached. Try again after midnight IST or add your own API key.",
            resetAt,
          );
        }
      }
    }

    const updates: Record<string, unknown> = {
      [field]: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    };

    transaction.set(nestedRef, { ...updates, date, uid }, { merge: true });
    // Admin-panel summaries ride in the same transaction: no extra reads.
    transaction.set(
      db.collection("admin_users").doc(uid),
      adminTotalsUpdate(action, 1),
      { merge: true },
    );
    transaction.set(
      db.collection("admin_users").doc(uid).collection("daily").doc(date),
      { date, [field]: FieldValue.increment(1) },
      { merge: true },
    );
    transaction.set(
      db.collection("admin_daily").doc(date),
      { date, [field]: FieldValue.increment(1) },
      { merge: true },
    );
    transaction.set(
      legacyRef,
      { ...updates, date, uid, [field]: FieldValue.increment(1) },
      { merge: true },
    );

    if (action === "aiCall") {
      transaction.set(
        globalRef,
        { aiCalls: FieldValue.increment(1), date, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    }

    if (legacySnapshot && !legacySnapshot.exists) {
      // A field write above is enough; the serverTimestamp/uid merge is atomic too.
    }

    return {
      ...current,
      [field]: current[field] + 1,
    };
  });

  void logActivity({ uid, event: "action_started", outcome: "ok", action, tier: "shared" });
  return { usage, status: isAdmin || isByok ? "bypassed" : "reserved" };
}

function adminTotalsUpdate(action: QuotaAction, delta: 1 | -1) {
  return {
    totals: { [countField(action)]: FieldValue.increment(delta) },
    lastActiveAt: FieldValue.serverTimestamp(),
  };
}

/** Admins and own-key users skip limits but still appear in usage summaries. */
async function recordBypassedUsage(
  uid: string,
  action: QuotaAction,
  date: string,
): Promise<void> {
  try {
    const db = getAdminDb();
    const batch = db.batch();
    batch.set(db.collection("admin_users").doc(uid), adminTotalsUpdate(action, 1), {
      merge: true,
    });
    batch.set(
      db.collection("admin_users").doc(uid).collection("daily").doc(date),
      { date, [countField(action)]: FieldValue.increment(1) },
      { merge: true },
    );
    batch.set(
      db.collection("admin_daily").doc(date),
      { date, [countField(action)]: FieldValue.increment(1) },
      { merge: true },
    );
    await batch.commit();
  } catch {
    // Usage summaries are diagnostics; they must never fail a request.
  }
}

/** A refund means the action failed after being reserved, so it is logged as a failure. */
export async function refundQuota(
  uid: string,
  action: QuotaAction,
  now = new Date(),
): Promise<void> {
  await refundQuotaCounters(uid, action, now);
  void logActivity({ uid, event: "action_failed", outcome: "failed", action });
}

async function refundQuotaCounters(
  uid: string,
  action: QuotaAction,
  now: Date,
): Promise<void> {
  const date = istDateKey(now);
  const field = countField(action);
  const db = getAdminDb();
  const nestedRef = db.collection("users").doc(uid).collection("usage").doc(date);
  const legacyRef = db.collection("usage").doc(`${uid}_${date}`);
  const globalRef = db.collection("usage_global").doc(date);

  await db.runTransaction(async (transaction) => {
    const [nestedSnapshot, legacySnapshot, globalSnapshot] = await Promise.all([
      transaction.get(nestedRef),
      transaction.get(legacyRef),
      action === "aiCall" ? transaction.get(globalRef) : Promise.resolve(undefined),
    ]);

    // Clamp per mirror so double refunds or bypassed reservations can never
    // drive a counter negative.
    const nestedCount = readCounter(nestedSnapshot?.data(), field);
    if (nestedCount > 0) {
      transaction.set(
        db.collection("admin_users").doc(uid),
        adminTotalsUpdate(action, -1),
        { merge: true },
      );
      transaction.set(
        db.collection("admin_users").doc(uid).collection("daily").doc(date),
        { date, [field]: FieldValue.increment(-1) },
        { merge: true },
      );
      transaction.set(
        db.collection("admin_daily").doc(date),
        { date, [field]: FieldValue.increment(-1) },
        { merge: true },
      );
      transaction.set(
        nestedRef,
        {
          [field]: nestedCount - 1,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    const legacyCount = readCounter(legacySnapshot?.data(), field);
    if (legacyCount > 0) {
      transaction.set(
        legacyRef,
        {
          [field]: legacyCount - 1,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    if (action === "aiCall") {
      const globalCount = readCounter(globalSnapshot?.data(), "aiCalls");
      if (globalCount > 0) {
        transaction.set(
          globalRef,
          {
            aiCalls: globalCount - 1,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
    }
  });
}

function readCounter(
  data: FirebaseFirestore.DocumentData | undefined,
  field: string,
): number {
  const raw = Number(data?.[field] ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.floor(raw);
}
