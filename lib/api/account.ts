import { apiFetch } from "@/lib/api/client";
import { getFirebaseAuth } from "@/lib/firebase/client";
import type { QuotaSnapshot } from "@/lib/limits/quota-display";

export interface AccountSettings {
  quota?: QuotaSnapshot;
  [key: string]: unknown;
}

const MAX_AGE_MS = 60_000;
let cached: { uid: string; at: number; request: Promise<AccountSettings> } | null =
  null;

/**
 * Account settings and usage, shared by the header, workspace and ads so one
 * page view makes one request. Pass `fresh` after an action that used quota.
 */
export function fetchAccount({
  fresh = false,
}: { fresh?: boolean } = {}): Promise<AccountSettings> {
  const uid = getFirebaseAuth().currentUser?.uid ?? "";
  if (
    !fresh &&
    cached?.uid === uid &&
    Date.now() - cached.at < MAX_AGE_MS
  ) {
    return cached.request;
  }

  const request = apiFetch("/api/settings").then(
    (response) => response.json() as Promise<AccountSettings>,
  );
  const entry = { uid, at: Date.now(), request };
  cached = entry;
  request.catch(() => {
    if (cached === entry) cached = null;
  });
  return request;
}
