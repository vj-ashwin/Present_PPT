import "server-only";

import { primaryAdminEmail } from "@/config/admins";
import {
  FREE_GENERATION_PAUSED_CODE,
  OWN_KEY_REQUIRED_CODE,
  USER_BLOCKED_CODE,
  evaluateAccess,
  isEmailDenied,
  type AccessCode,
  type AdminUserDoc,
} from "@/lib/admin/policy";
import { getAdminSettings } from "@/lib/admin/settings";
import { getAdminDb } from "@/lib/firebase/admin";

export class UserBlockedError extends Error {
  constructor(
    readonly code: AccessCode,
    message: string,
    readonly until: number | null = null,
  ) {
    super(message);
    this.name = "UserBlockedError";
  }
}

export function isUserBlockedError(error: unknown): error is UserBlockedError {
  return error instanceof UserBlockedError;
}

// Short on purpose: an admin block must reach every server instance quickly.
const CACHE_MS = 5_000;
const cache = new Map<string, { at: number; doc: AdminUserDoc | null }>();

export function invalidateAdminUserCache(uid?: string): void {
  if (uid) cache.delete(uid);
  else cache.clear();
}

export async function getAdminUserDoc(uid: string): Promise<AdminUserDoc | null> {
  const hit = cache.get(uid);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.doc;

  let doc: AdminUserDoc | null = null;
  try {
    const snapshot = await getAdminDb().collection("admin_users").doc(uid).get();
    doc = snapshot.exists ? (snapshot.data() as AdminUserDoc) : null;
  } catch {
    // Without the record the user keeps normal access and global limits.
    doc = null;
  }
  cache.set(uid, { at: Date.now(), doc });
  return doc;
}

function contact(): string {
  const email = primaryAdminEmail();
  return email ? ` Contact ${email}.` : "";
}

function messageFor(code: AccessCode, reason?: string | null): string {
  if (code === USER_BLOCKED_CODE) {
    return `Your access has been paused by the administrator${
      reason ? `: ${reason}` : "."
    }${contact()}`;
  }
  if (code === OWN_KEY_REQUIRED_CODE) {
    return `The administrator requires you to use your own API key. Add it in Settings.${contact()}`;
  }
  return `Free generation is paused right now. Add your own API key in Settings to continue, or try again later.${contact()}`;
}

/**
 * Throws before any quota reservation or provider call. Viewing, editing and
 * exporting existing decks never call this, so blocked users keep those.
 */
export async function assertUserAllowed(
  uid: string,
  context: { isAdmin: boolean; hasOwnKey: boolean; email?: string | null },
): Promise<void> {
  if (context.isAdmin) return;

  const [doc, settings] = await Promise.all([
    getAdminUserDoc(uid),
    getAdminSettings(),
  ]);
  const decision = evaluateAccess(
    doc,
    {
      isAdmin: context.isAdmin,
      hasOwnKey: context.hasOwnKey,
      pauseFreeGeneration: settings.pauseFreeGeneration,
      denied: isEmailDenied(context.email, settings.denylist),
    },
    Date.now(),
  );
  if (!decision.allowed && decision.code) {
    throw new UserBlockedError(
      decision.code,
      messageFor(decision.code, decision.reason),
      decision.until ?? null,
    );
  }
}

/** The message a user would get if they tried an AI action now, or null. */
export async function getAccessNotice(
  uid: string,
  context: { isAdmin: boolean; hasOwnKey: boolean; email?: string | null },
): Promise<string | null> {
  try {
    await assertUserAllowed(uid, context);
    return null;
  } catch (error) {
    if (isUserBlockedError(error)) return error.message;
    return null;
  }
}

/**
 * Second line of defence for the key cascade: even if a route skipped
 * assertUserAllowed, an own-key-only user never reaches a server key.
 */
export async function assertNotOwnKeyOnly(uid: string): Promise<void> {
  if ((await getAdminUserDoc(uid))?.ownKeyOnly === true) {
    throw new UserBlockedError(OWN_KEY_REQUIRED_CODE, messageFor(OWN_KEY_REQUIRED_CODE));
  }
}

export { FREE_GENERATION_PAUSED_CODE, OWN_KEY_REQUIRED_CODE, USER_BLOCKED_CODE };
