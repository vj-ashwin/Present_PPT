import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";

/** Versions kept per project; older ones are removed when a new one is made. */
export const MAX_VERSIONS = 20;
const PRUNE_BATCH = 30;
const ACTIVE_ID = "active";

const SUMMARY_FIELDS = [
  "title",
  "slideCount",
  "approved",
  "createdAt",
  "generationProvider",
  "generationModel",
];

/**
 * Newest versions first, without their slides. `active` is only a copy of the
 * selected version, so it never counts as one. With `prune`, versions past the
 * limit are deleted; use it only right after creating a version, when the
 * active one is the newest.
 */
export async function listVersions(
  projectRef: FirebaseFirestore.DocumentReference,
  collection: "decks" | "outlines",
  { prune = false }: { prune?: boolean } = {},
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const snapshot = await projectRef
    .collection(collection)
    .orderBy("createdAt", "desc")
    .limit(MAX_VERSIONS + 1 + (prune ? PRUNE_BATCH : 0))
    .select(...SUMMARY_FIELDS)
    .get();
  const versions = snapshot.docs.filter((doc) => doc.id !== ACTIVE_ID);

  const expired = prune ? versions.slice(MAX_VERSIONS) : [];
  if (expired.length > 0) {
    const batch = getAdminDb().batch();
    for (const doc of expired) batch.delete(doc.ref);
    await batch.commit().catch((error: unknown) => {
      console.error(
        JSON.stringify({
          event: "version_prune_failed",
          errorName: error instanceof Error ? error.name : typeof error,
        }),
      );
    });
  }

  return versions
    .slice(0, MAX_VERSIONS)
    .map((doc) => ({ id: doc.id, data: doc.data() }));
}
