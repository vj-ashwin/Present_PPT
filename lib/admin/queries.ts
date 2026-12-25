import "server-only";

import type { UserRecord } from "firebase-admin/auth";
import { Timestamp } from "firebase-admin/firestore";
import { isAdminEmail } from "@/config/admins";
import { purgeExpiredLogs } from "@/lib/admin/logs";
import { isEmailDenied } from "@/lib/admin/policy";
import { getAdminSettings, type AdminSettings } from "@/lib/admin/settings";
import type {
  AuditListData,
  DailyUsageRow,
  LogListData,
  LogRow,
  OverviewData,
  ProjectRow,
  UsageTotals,
  UserDetailData,
  UserListData,
  UserRole,
  UserRow,
  UserStatus,
} from "@/lib/admin/types";
import { istDateKey, nextIstMidnight } from "@/lib/auth/quota";
import { ApiError } from "@/lib/firebase/api-auth";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { getTierStatuses } from "@/lib/generation/key-tiers";
import { toNullableIsoString } from "@/lib/projects/dto";

const PAGE_SIZE = 25;
const LOG_PAGE_SIZE = 50;
const HISTORY_DAYS = 30;
const PROJECT_LIMIT = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

type Data = Record<string, unknown>;

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

export function totalsFrom(data: Data | undefined): UsageTotals {
  return {
    pptCount: num(data?.pptCount),
    outlineCount: num(data?.outlineCount),
    sourceCount: num(data?.sourceCount),
    regenCount: num(data?.regenCount),
    aiCalls: num(data?.aiCalls),
  };
}

const TOTAL_FIELDS = Object.keys(totalsFrom(undefined)) as Array<
  keyof UsageTotals
>;

/** One day's usage document: metered actions plus own-key and admin actions. */
export function dayTotalsFrom(data: Data | undefined): UsageTotals {
  const metered = totalsFrom(data);
  const unmetered = totalsFrom(data?.unmetered as Data | undefined);
  return Object.fromEntries(
    TOTAL_FIELDS.map((field) => [field, metered[field] + unmetered[field]]),
  ) as unknown as UsageTotals;
}

function combineTotals(
  first: UsageTotals,
  second: UsageTotals,
  pick: (a: number, b: number) => number,
): UsageTotals {
  return Object.fromEntries(
    TOTAL_FIELDS.map((field) => [field, pick(first[field], second[field])]),
  ) as unknown as UsageTotals;
}

function usageRef(uid: string, date: string) {
  return getAdminDb().collection("users").doc(uid).collection("usage").doc(date);
}

const emptyTotals = (): UsageTotals => totalsFrom(undefined);

function startOfIstDay(now = new Date()): Date {
  return new Date(nextIstMidnight(now).getTime() - DAY_MS);
}

function dateKeysBack(days: number, now = new Date()): string[] {
  return Array.from({ length: days }, (_, index) =>
    istDateKey(new Date(now.getTime() - index * DAY_MS)),
  );
}

/** A missing log index must not take the whole overview down. */
function logCountFailure(error: unknown): null {
  console.error(
    JSON.stringify({
      event: "admin_log_count_failed",
      message: error instanceof Error ? error.name : "unknown",
    }),
  );
  return null;
}

export async function getOverview(now = new Date()): Promise<OverviewData> {
  const db = getAdminDb();
  const date = istDateKey(now);
  const since = Timestamp.fromDate(startOfIstDay(now));
  void purgeExpiredLogs();

  const [active, tracked, failures, blocked, tiers, settings] =
    await Promise.all([
      db.collection("admin_users").where("lastActiveAt", ">=", since).select().get(),
      db.collection("admin_users").count().get(),
      db
        .collection("activity_logs")
        .where("outcome", "==", "failed")
        .where("createdAt", ">=", since)
        .count()
        .get()
        .catch(logCountFailure),
      db
        .collection("activity_logs")
        .where("outcome", "==", "blocked")
        .where("createdAt", ">=", since)
        .count()
        .get()
        .catch(logCountFailure),
      getTierStatuses(),
      getAdminSettings(),
    ]);

  const usage =
    active.docs.length > 0
      ? await db.getAll(...active.docs.map((doc) => usageRef(doc.id, date)))
      : [];

  return {
    date,
    today: usage.reduce(
      (sum, doc) =>
        combineTotals(sum, dayTotalsFrom(doc.data()), (a, b) => a + b),
      emptyTotals(),
    ),
    activeUsersToday: active.docs.length,
    trackedUsers: tracked.data().count,
    failuresToday: failures?.data().count ?? null,
    blockedToday: blocked?.data().count ?? null,
    tiers,
    settings,
  };
}

function roleOf(record: UserRecord, hasKey: boolean): UserRole {
  if (record.emailVerified && isAdminEmail(record.email)) return "admin";
  return hasKey ? "own-key" : "free";
}

function statusOf(record: UserRecord, control: Data | undefined, nowMs: number): UserStatus {
  if (record.disabled) return "suspended";
  if (control?.blocked === true) {
    const until = typeof control.blockedUntilMs === "number" ? control.blockedUntilMs : null;
    if (until === null || until > nowMs) return "blocked";
  }
  return "active";
}

function hasOwnKeyData(data: Data | undefined): boolean {
  return Boolean(data?.geminiApiKey || data?.nvidiaApiKey);
}

function describeRestrictions(
  record: UserRecord,
  control: Data | undefined,
  hasKey: boolean,
  settings: AdminSettings,
  nowMs: number,
): { status: UserStatus; restrictions: string[] } {
  const restrictions: string[] = [];
  let status = statusOf(record, control, nowMs);
  const isAdmin = roleOf(record, hasKey) === "admin";
  if (isAdmin) return { status: "active", restrictions };

  if (status === "suspended") restrictions.push("Account suspended");
  if (status === "blocked") {
    const until = typeof control?.blockedUntilMs === "number" ? control.blockedUntilMs : null;
    const reason = typeof control?.blockReason === "string" ? `: ${control.blockReason}` : "";
    restrictions.push(
      until === null
        ? `Blocked until unblocked${reason}`
        : `Blocked until ${new Date(until).toLocaleString()}${reason}`,
    );
  }
  if (isEmailDenied(record.email, settings.denylist)) {
    restrictions.push("On the denylist");
    if (status === "active") status = "restricted";
  }
  if (control?.ownKeyOnly === true) {
    restrictions.push(hasKey ? "Own key only (has a key)" : "Own key required (none saved)");
    if (!hasKey && status === "active") status = "restricted";
  }
  if (settings.pauseFreeGeneration && !hasKey) {
    restrictions.push("Free generation paused (global)");
    if (status === "active") status = "restricted";
  }
  const limits = (control?.limits ?? {}) as Data;
  if (Object.keys(limits).length > 0) restrictions.push("Custom daily limits");
  return { status, restrictions };
}

async function buildRows(records: UserRecord[], now = new Date()): Promise<UserRow[]> {
  if (records.length === 0) return [];
  const settings = await getAdminSettings();
  const db = getAdminDb();
  const date = istDateKey(now);

  const controlRefs = records.map((r) => db.collection("admin_users").doc(r.uid));
  const dailyRefs = records.map((r) => usageRef(r.uid, date));
  const keyRefs = records.map((r) =>
    db.collection("users").doc(r.uid).collection("settings").doc("credentials"),
  );
  const [controls, dailies, keys] = await Promise.all([
    db.getAll(...controlRefs),
    db.getAll(...dailyRefs),
    db.getAll(...keyRefs),
  ]);

  return records.map((record, index) => {
    const control = controls[index]?.data();
    const hasKey = hasOwnKeyData(keys[index]?.data());
    const { status, restrictions } = describeRestrictions(record, control, hasKey, settings, now.getTime());
    return {
      uid: record.uid,
      name: record.displayName ?? null,
      email: record.email ?? null,
      role: roleOf(record, hasKey),
      status,
      restrictions,
      createdAt: record.metadata.creationTime
        ? new Date(record.metadata.creationTime).toISOString()
        : null,
      lastSignInAt: record.metadata.lastSignInTime
        ? new Date(record.metadata.lastSignInTime).toISOString()
        : null,
      lastActiveAt: toNullableIsoString(control?.lastActiveAt),
      today: dayTotalsFrom(dailies[index]?.data()),
      lifetime: totalsFrom(control?.totals as Data | undefined),
    };
  });
}

export async function listUsers(options: {
  pageToken?: string;
  query?: string;
}): Promise<UserListData> {
  const auth = getAdminAuth();
  const query = options.query?.trim().toLowerCase();

  if (query) {
    // Firebase Auth has no prefix search, so a search is an exact email lookup.
    try {
      const record = await auth.getUserByEmail(query);
      return { users: await buildRows([record]), nextPageToken: null };
    } catch {
      return { users: [], nextPageToken: null };
    }
  }

  const result = await auth.listUsers(PAGE_SIZE, options.pageToken || undefined);
  return {
    users: await buildRows(result.users),
    nextPageToken: result.pageToken ?? null,
  };
}

function logRowFrom(id: string, data: Data): LogRow {
  const str = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    id,
    uid: str(data.uid),
    event: str(data.event) ?? "unknown",
    outcome: str(data.outcome) ?? "unknown",
    action: str(data.action),
    tier: str(data.tier),
    provider: str(data.provider),
    model: str(data.model),
    durationMs: typeof data.durationMs === "number" ? data.durationMs : null,
    errorCode: str(data.errorCode),
    projectId: str(data.projectId),
    createdAt: toNullableIsoString(data.createdAt),
  };
}

export async function getUserDetail(uid: string, now = new Date()): Promise<UserDetailData> {
  let record: UserRecord;
  try {
    record = await getAdminAuth().getUser(uid);
  } catch {
    throw new ApiError("User not found.", 404);
  }

  const db = getAdminDb();
  const [rows, controlSnap, keySnap, historySnaps, projectSnap, eventsSnap] =
    await Promise.all([
      buildRows([record], now),
      db.collection("admin_users").doc(uid).get(),
      db.collection("users").doc(uid).collection("settings").doc("credentials").get(),
      db.getAll(
        ...dateKeysBack(HISTORY_DAYS, now).map((key) => usageRef(uid, key)),
        ...dateKeysBack(HISTORY_DAYS, now).map((key) =>
          db.collection("admin_users").doc(uid).collection("daily").doc(key),
        ),
      ),
      db
        .collection("users")
        .doc(uid)
        .collection("projects")
        .orderBy("updatedAt", "desc")
        .limit(PROJECT_LIMIT)
        .get(),
      db
        .collection("activity_logs")
        .where("uid", "==", uid)
        .orderBy("createdAt", "desc")
        .limit(20)
        .get(),
    ]);

  const user = rows[0];
  if (!user) throw new ApiError("User not found.", 404);

  const control = (controlSnap.data() ?? {}) as Data;
  const historyDates = dateKeysBack(HISTORY_DAYS, now);
  const history: DailyUsageRow[] = historyDates
    .map((day, index) => ({
      date: day,
      // Before usage was merged into one document, own-key and admin actions
      // were counted only in the older copy, which included metered ones too.
      ...combineTotals(
        dayTotalsFrom(historySnaps[index]?.data()),
        totalsFrom(historySnaps[index + historyDates.length]?.data()),
        Math.max,
      ),
    }))
    .filter((row) => Object.values(row).some((value) => typeof value === "number" && value > 0));

  const projects: ProjectRow[] = await Promise.all(
    projectSnap.docs.map(async (doc) => {
      const data = doc.data();
      const sources = await doc.ref.collection("sources").count().get();
      return {
        id: doc.id,
        title: typeof data.title === "string" ? data.title : "Untitled project",
        subject: typeof data.subject === "string" ? data.subject : "",
        sourceCount: sources.data().count,
        createdAt: toNullableIsoString(data.createdAt),
        updatedAt: toNullableIsoString(data.updatedAt ?? data.createdAt),
      };
    }),
  );

  const limits = (control.limits ?? {}) as Data;
  const extra = (control.extraToday ?? {}) as Data;
  const pick = (source: Data) =>
    Object.fromEntries(
      (["ppt", "outline", "source", "regen"] as const)
        .filter((key) => typeof source[key] === "number")
        .map((key) => [key, source[key] as number]),
    );

  return {
    user,
    control: {
      blocked: user.status === "blocked",
      blockReason: typeof control.blockReason === "string" ? control.blockReason : null,
      blockedUntil:
        typeof control.blockedUntilMs === "number"
          ? new Date(control.blockedUntilMs).toISOString()
          : null,
      ownKeyOnly: control.ownKeyOnly === true,
      limits: pick(limits),
      extraToday: extra.date === istDateKey(now) ? pick(extra) : {},
    },
    hasOwnKey: hasOwnKeyData(keySnap.data()),
    history,
    projects,
    recentEvents: eventsSnap.docs.map((doc) => logRowFrom(doc.id, doc.data())),
  };
}

export async function listLogs(filters: {
  uid?: string;
  event?: string;
  outcome?: string;
  fromMs?: number;
  cursor?: number;
}): Promise<LogListData> {
  let query: FirebaseFirestore.Query = getAdminDb().collection("activity_logs");

  // One equality filter keeps the query on a single composite index; the rest
  // are applied to the fetched page.
  if (filters.uid) query = query.where("uid", "==", filters.uid);
  else if (filters.event) query = query.where("event", "==", filters.event);
  else if (filters.outcome) query = query.where("outcome", "==", filters.outcome);

  query = query.orderBy("createdAt", "desc");
  if (filters.fromMs) query = query.where("createdAt", ">=", Timestamp.fromMillis(filters.fromMs));
  if (filters.cursor) query = query.startAfter(Timestamp.fromMillis(filters.cursor));

  const snapshot = await query.limit(LOG_PAGE_SIZE).get();
  let logs = snapshot.docs.map((doc) => logRowFrom(doc.id, doc.data()));
  if (filters.uid && filters.event) logs = logs.filter((row) => row.event === filters.event);
  if ((filters.uid || filters.event) && filters.outcome) {
    logs = logs.filter((row) => row.outcome === filters.outcome);
  }

  const last = snapshot.docs.at(-1)?.data().createdAt as { toMillis?: () => number } | undefined;
  return {
    logs,
    nextCursor:
      snapshot.docs.length === LOG_PAGE_SIZE && last?.toMillis
        ? String(last.toMillis())
        : null,
  };
}

export async function listAudit(cursor?: number): Promise<AuditListData> {
  let query = getAdminDb()
    .collection("admin_audit")
    .orderBy("createdAt", "desc") as FirebaseFirestore.Query;
  if (cursor) query = query.startAfter(Timestamp.fromMillis(cursor));
  const snapshot = await query.limit(LOG_PAGE_SIZE).get();
  const str = (value: unknown) => (typeof value === "string" ? value : null);
  const obj = (value: unknown) =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : null;

  const last = snapshot.docs.at(-1)?.data().createdAt as { toMillis?: () => number } | undefined;
  return {
    entries: snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        adminUid: str(data.adminUid) ?? "",
        adminEmail: str(data.adminEmail),
        action: str(data.action) ?? "unknown",
        targetUid: str(data.targetUid),
        targetEmail: str(data.targetEmail),
        reason: str(data.reason),
        before: obj(data.before),
        after: obj(data.after),
        createdAt: toNullableIsoString(data.createdAt),
      };
    }),
    nextCursor:
      snapshot.docs.length === LOG_PAGE_SIZE && last?.toMillis
        ? String(last.toMillis())
        : null,
  };
}

export { emptyTotals };
