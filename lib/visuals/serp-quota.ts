import "server-only";

import { FieldValue } from "firebase-admin/firestore";
import { MAX_SERP_SEARCHES_PER_DAY } from "@/config/image-limits";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/firebase/api-auth";

/**
 * Per-user daily cap for Google image searches. Separate from AI quotas:
 * these are SerpApi calls, not model calls, and never touch AI counters.
 */
function serpUsageRef(uid: string, date: string) {
  return getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("serpUsage")
    .doc(date);
}

export function serpUsageDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Counts one search against today's cap or throws a 429. Returns a refund. */
export async function reserveSerpSearch(
  uid: string,
  limit = MAX_SERP_SEARCHES_PER_DAY,
): Promise<() => Promise<void>> {
  const date = serpUsageDate();
  const ref = serpUsageRef(uid, date);

  await getAdminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const used = Number(snapshot.data()?.count ?? 0) || 0;
    if (used >= limit) {
      throw new ApiError(
        `Daily Google image search limit reached (${limit}). Use Wikimedia, Stock photos, an image URL, or upload your own, or try again tomorrow.`,
        429,
      );
    }
    transaction.set(ref, { count: used + 1, date }, { merge: true });
  });

  return async () => {
    await ref.set({ count: FieldValue.increment(-1) }, { merge: true });
  };
}
