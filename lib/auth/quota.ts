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

function limitForAction(action: QuotaAction): number {
  if (action === "ppt") return DAILY_PPT_LIMIT;
  if (action === "outline") return DAILY_OUTLINE_LIMIT;
  if (action === "source") return DAILY_SOURCE_LIMIT;
  if (action === "regen") return DAILY_SLIDE_REGENERATIONS;
  return DAILY_AI_CALLS_PER_USER;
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

  const remaining = {
    pptCount: isAdmin || isByok ? -1 : Math.max(0, DAILY_PPT_LIMIT - usage.pptCount),
    outlineCount: isAdmin || isByok
      ? -1
      : Math.max(0, DAILY_OUTLINE_LIMIT - usage.outlineCount),
    sourceCount: isAdmin || isByok
      ? -1
      : Math.max(0, DAILY_SOURCE_LIMIT - usage.sourceCount),
    regenCount: isAdmin || isByok
      ? -1
      : Math.max(0, DAILY_SLIDE_REGENERATIONS - usage.regenCount),
    aiCalls: isAdmin || isByok
      ? -1
      : Math.max(0, DAILY_AI_CALLS_PER_USER - usage.aiCalls),
  };

  const limits: UsageCounts = {
    pptCount: DAILY_PPT_LIMIT,
    outlineCount: DAILY_OUTLINE_LIMIT,
    sourceCount: DAILY_SOURCE_LIMIT,
    regenCount: DAILY_SLIDE_REGENERATIONS,
    aiCalls: DAILY_AI_CALLS_PER_USER,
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
  if (verifiedAdminFromToken(token)) return;
  if (await hasByokKey(uid)) return;
  if (limitForAction(action) <= 0) {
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

  if (isAdmin || isByok) {
    return { usage: usageFromData(undefined), status: "bypassed" };
  }

  // A configured limit of 0 disables the action for free users entirely. Throw
  // before touching Firestore or letting any route reach a provider call.
  if (limitForAction(action) <= 0) {
    throw new FreeLimitZeroError(action);
  }

  const date = istDateKey(now);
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
      const limit = limitForAction(action);
      const count = countForUsage(current, action);
      if (count >= limit) {
        throw new QuotaExceededError(
          action,
          `Daily ${QUOTA_LABELS[action]} limit reached. Resets at midnight IST. Add your own API key for no daily limit.`,
          resetAt,
        );
      }

      if (action === "aiCall" && GLOBAL_DAILY_AI_CALL_CAP > 0) {
        const globalCalls = Number(globalSnapshot?.data()?.aiCalls ?? 0) || 0;
        if (globalCalls >= GLOBAL_DAILY_AI_CALL_CAP) {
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

  return { usage, status: isAdmin || isByok ? "bypassed" : "reserved" };
}

export async function refundQuota(
  uid: string,
  action: QuotaAction,
  now = new Date(),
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
