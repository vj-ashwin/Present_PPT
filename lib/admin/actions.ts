import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { isAdminEmail } from "@/config/admins";
import { invalidateAdminUserCache } from "@/lib/admin/access";
import { writeAudit } from "@/lib/admin/audit";
import { clampRetentionDays, type LimitAction } from "@/lib/admin/policy";
import type { GlobalActionInput, UserActionInput } from "@/lib/admin/schemas";
import { getAdminSettings, invalidateAdminSettings } from "@/lib/admin/settings";
import { istDateKey } from "@/lib/auth/quota";
import { ApiError } from "@/lib/firebase/api-auth";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { clearTierCooldown } from "@/lib/generation/key-tiers";
import { deleteImagePrefix, projectImagePrefix } from "@/lib/images/slide-image-storage";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RETENTION_BATCH = 300;
const LIMIT_KEYS: LimitAction[] = ["ppt", "outline", "source", "regen"];

type Data = Record<string, unknown>;

export interface ActionResult {
  ok: true;
  message: string;
  done?: boolean;
  nextCursor?: number | null;
}

function pickControl(data: Data | undefined): Data {
  return {
    blocked: data?.blocked === true,
    blockedUntilMs: data?.blockedUntilMs ?? null,
    suspended: data?.suspended === true,
    ownKeyOnly: data?.ownKeyOnly === true,
    limits: data?.limits ?? {},
    extraToday: data?.extraToday ?? null,
  };
}

/** Admins can never be the target of an admin control, including themselves. */
export function assertTargetAllowed(
  admin: DecodedIdToken,
  target: { uid: string; email?: string | null; emailVerified?: boolean },
): void {
  if (target.uid === admin.uid) {
    throw new ApiError("You can not use admin controls on your own account.", 403);
  }
  if (target.emailVerified && isAdminEmail(target.email)) {
    throw new ApiError("Admin accounts can not be controlled from the panel.", 403);
  }
}

async function deleteUserData(uid: string): Promise<void> {
  const db = getAdminDb();
  const userRef = db.collection("users").doc(uid);

  // Uploaded files live outside Firestore, so remove them per project first.
  // recursiveDelete is idempotent, so re-running the action resumes a partial delete.
  const projects = await userRef.collection("projects").listDocuments();
  for (const project of projects) {
    try {
      await deleteImagePrefix(projectImagePrefix(project.id));
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "admin_delete_images_failed",
          errorName: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }

  await db.recursiveDelete(userRef);
  await db.recursiveDelete(db.collection("admin_users").doc(uid));
  invalidateAdminUserCache(uid);
}

export async function performUserAction(
  admin: DecodedIdToken,
  uid: string,
  input: UserActionInput,
  now = new Date(),
): Promise<ActionResult> {
  const auth = getAdminAuth();
  let record;
  try {
    record = await auth.getUser(uid);
  } catch {
    throw new ApiError("User not found.", 404);
  }
  assertTargetAllowed(admin, record);

  const db = getAdminDb();
  const controlRef = db.collection("admin_users").doc(uid);
  const target = { uid, email: record.email ?? null };
  const date = istDateKey(now);
  const before = pickControl((await controlRef.get()).data());
  let message = "Done.";
  let after: Data | null = null;

  switch (input.action) {
    case "block": {
      const until = input.hours === null ? null : now.getTime() + input.hours * HOUR_MS;
      await controlRef.set(
        { blocked: true, blockReason: input.reason, blockedUntilMs: until, blockedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
      message = until === null ? "User blocked from AI actions." : `User blocked for ${input.hours} hour(s).`;
      break;
    }
    case "unblock":
      await controlRef.set(
        { blocked: false, blockReason: FieldValue.delete(), blockedUntilMs: FieldValue.delete() },
        { merge: true },
      );
      message = "User unblocked.";
      break;
    case "suspend":
      await auth.updateUser(uid, { disabled: true });
      await auth.revokeRefreshTokens(uid);
      await controlRef.set({ suspended: true, suspendReason: input.reason }, { merge: true });
      message = "Account suspended and signed out everywhere.";
      break;
    case "unsuspend":
      await auth.updateUser(uid, { disabled: false });
      await controlRef.set({ suspended: false, suspendReason: FieldValue.delete() }, { merge: true });
      message = "Account re-enabled.";
      break;
    case "signOut":
      await auth.revokeRefreshTokens(uid);
      message = "Signed out everywhere.";
      break;
    case "setLimits": {
      const patch: Data = {};
      for (const key of LIMIT_KEYS) {
        const value = input.limits[key];
        if (value === undefined) continue;
        patch[key] = value === null ? FieldValue.delete() : value;
      }
      await controlRef.set({ limits: patch }, { merge: true });
      message = "Custom limits saved.";
      break;
    }
    case "setOwnKeyOnly":
      await controlRef.set({ ownKeyOnly: input.value }, { merge: true });
      message = input.value ? "User must now use their own API key." : "Own-key-only removed.";
      break;
    case "grantCredits": {
      const current = (before.extraToday ?? null) as ({ date?: string } & Data) | null;
      const next: Data = { date, ...(current?.date === date ? current : {}) };
      for (const key of LIMIT_KEYS) {
        const add = input.credits[key];
        if (typeof add === "number" && add > 0) {
          next[key] = (typeof next[key] === "number" ? (next[key] as number) : 0) + add;
        }
      }
      next.date = date;
      await controlRef.set({ extraToday: next }, { merge: true });
      message = "Extra credits granted for today.";
      break;
    }
    case "resetToday":
      await Promise.all([
        db.collection("users").doc(uid).collection("usage").doc(date).delete(),
        db.collection("usage").doc(`${uid}_${date}`).delete(),
      ]);
      message = "Today's usage reset.";
      break;
    case "removeApiKey":
      await db.collection("users").doc(uid).collection("settings").doc("credentials").delete();
      message = "Saved API key removed.";
      break;
    case "deleteData":
    case "removeUser": {
      if (input.confirmEmail.trim().toLowerCase() !== (record.email ?? "").toLowerCase()) {
        throw new ApiError("The typed email does not match this user.", 400);
      }
      await deleteUserData(uid);
      if (input.action === "removeUser") {
        await auth.deleteUser(uid);
        message = "User and all data removed.";
      } else {
        message = "User data deleted. The account still exists.";
      }
      break;
    }
  }

  if (input.action !== "deleteData" && input.action !== "removeUser") {
    invalidateAdminUserCache(uid);
    after = pickControl((await controlRef.get()).data());
  }

  await writeAudit({
    admin,
    action: input.action,
    reason: input.reason,
    target,
    before: input.action === "deleteData" || input.action === "removeUser" ? null : before,
    after,
  });
  return { ok: true, message };
}

export async function performGlobalAction(
  admin: DecodedIdToken,
  input: GlobalActionInput,
): Promise<ActionResult> {
  const db = getAdminDb();
  const settingsRef = db.collection("admin_settings").doc("global");

  if (input.action === "clearTierCooldown") {
    await clearTierCooldown(input.tier, input.provider);
    await writeAudit({
      admin,
      action: "clearTierCooldown",
      reason: input.reason,
      after: { tier: input.tier, provider: input.provider },
    });
    return { ok: true, message: `${input.tier} ${input.provider} cooldown cleared.` };
  }

  if (input.action === "applyRetention") {
    const settings = await getAdminSettings();
    const days = clampRetentionDays(settings.logRetentionDays);
    let query = db.collection("activity_logs").orderBy("createdAt", "asc");
    if (input.cursor) query = query.startAfter(Timestamp.fromMillis(input.cursor));
    const snapshot = await query.limit(RETENTION_BATCH).get();

    const batch = db.batch();
    for (const doc of snapshot.docs) {
      const created = doc.get("createdAt") as Timestamp | undefined;
      if (!created) continue;
      batch.update(doc.ref, { expiresAt: Timestamp.fromMillis(created.toMillis() + days * DAY_MS) });
    }
    if (!snapshot.empty) await batch.commit();

    const done = snapshot.docs.length < RETENTION_BATCH;
    const last = snapshot.docs.at(-1)?.get("createdAt") as Timestamp | undefined;
    // The audit entry is written once, on the first batch of a run.
    if (!input.cursor) {
      await writeAudit({ admin, action: "applyRetention", reason: input.reason, after: { days } });
    }
    return {
      ok: true,
      done,
      nextCursor: done ? null : (last?.toMillis() ?? null),
      message: done ? "Retention applied to existing logs." : "Applying retention...",
    };
  }

  const before = await getAdminSettings();
  const patch: Data = { updatedAt: FieldValue.serverTimestamp() };
  const changed: Data = {};
  const previous: Data = {};

  if (input.pauseFreeGeneration !== undefined) {
    patch.pauseFreeGeneration = input.pauseFreeGeneration;
    changed.pauseFreeGeneration = input.pauseFreeGeneration;
    previous.pauseFreeGeneration = before.pauseFreeGeneration;
  }
  if (input.maintenanceMessage !== undefined) {
    patch.maintenanceMessage = input.maintenanceMessage ?? FieldValue.delete();
    changed.maintenanceMessage = input.maintenanceMessage;
    previous.maintenanceMessage = before.maintenanceMessage;
  }
  if (input.logRetentionDays !== undefined) {
    patch.logRetentionDays = input.logRetentionDays;
    changed.logRetentionDays = input.logRetentionDays;
    previous.logRetentionDays = before.logRetentionDays;
  }
  if (input.limits) {
    const limitsPatch: Data = {};
    for (const key of LIMIT_KEYS) {
      const value = input.limits[key];
      if (value === undefined) continue;
      limitsPatch[key] = value === null ? FieldValue.delete() : value;
    }
    patch.limits = limitsPatch;
    changed.limits = input.limits;
    previous.limits = before.limits;
  }
  if (input.globalDailyCap !== undefined) {
    patch.globalDailyCap = input.globalDailyCap ?? FieldValue.delete();
    changed.globalDailyCap = input.globalDailyCap;
    previous.globalDailyCap = before.globalDailyCap;
  }
  if (input.denylist !== undefined) {
    patch.denylist = input.denylist;
    changed.denylist = input.denylist;
    previous.denylist = before.denylist;
  }

  if (Object.keys(changed).length === 0) {
    throw new ApiError("Nothing to change.", 400);
  }

  await settingsRef.set(patch, { merge: true });
  invalidateAdminSettings();
  await writeAudit({
    admin,
    action: "updateSettings",
    reason: input.reason,
    before: previous,
    after: changed,
  });
  return { ok: true, message: "Settings saved." };
}