import "server-only";

import type { DecodedIdToken } from "firebase-admin/auth";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";

export interface AuditInput {
  admin: DecodedIdToken;
  action: string;
  reason: string;
  target?: { uid: string; email: string | null } | null;
  /** Small, non-sensitive snapshots of the changed fields only. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/**
 * One audit entry per admin action. Unlike activity logs this must not be
 * best-effort: if it can not be written the action is reported as failed.
 */
export async function writeAudit(input: AuditInput): Promise<string> {
  const ref = await getAdminDb()
    .collection("admin_audit")
    .add({
      adminUid: input.admin.uid,
      adminEmail: input.admin.email ?? null,
      action: input.action,
      reason: input.reason,
      targetUid: input.target?.uid ?? null,
      targetEmail: input.target?.email ?? null,
      before: input.before ?? null,
      after: input.after ?? null,
      createdAt: FieldValue.serverTimestamp(),
    });
  return ref.id;
}