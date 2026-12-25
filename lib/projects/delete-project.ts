import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
import {
  deleteImagePrefix,
  projectImagePrefix,
} from "@/lib/images/slide-image-storage";
import { exportPrefix } from "@/lib/export/export-storage";

/** Deletes a project with its images, archived exports and subcollections. */
export async function deleteProject(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<void> {
  const cleanups = await Promise.allSettled([
    deleteImagePrefix(projectImagePrefix(projectRef.id)),
    deleteImagePrefix(exportPrefix(projectRef.id)),
  ]);
  for (const cleanup of cleanups) {
    if (cleanup.status === "fulfilled") continue;
    const reason: unknown = cleanup.reason;
    console.error(
      JSON.stringify({
        event: "project_storage_cleanup_failed",
        errorName: reason instanceof Error ? reason.name : typeof reason,
      }),
    );
  }
  await getAdminDb().recursiveDelete(projectRef);
}
