import "server-only";

import { FieldValue } from "firebase-admin/firestore";
import { toIsoString } from "@/lib/outline/store";
import type { SlideGenerationProgress } from "@/lib/projects/progress";

const PROGRESS_DOC_ID = "progress";

function toSlideProgress(
  raw: Record<string, unknown> | undefined,
): SlideGenerationProgress | null {
  if (!raw) return null;

  if (
    raw.stage !== "generating" &&
    raw.stage !== "saving" &&
    raw.stage !== "completed" &&
    raw.stage !== "failed"
  ) {
    return null;
  }

  const count = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.floor(value))
      : 0;

  return {
    stage: raw.stage,
    slidesCompleted: count(raw.slidesCompleted),
    totalSlides: count(raw.totalSlides),
    currentBatch: count(raw.currentBatch),
    totalBatches: count(raw.totalBatches),
    startedAt: toIsoString(raw.startedAt),
    updatedAt: toIsoString(raw.updatedAt),
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

export async function loadSlideProgress(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<SlideGenerationProgress | null> {
  const snapshot = await projectRef
    .collection("decks")
    .doc(PROGRESS_DOC_ID)
    .get();
  if (!snapshot.exists) return null;
  return toSlideProgress(snapshot.data());
}

export async function markSlideProgress(
  projectRef: FirebaseFirestore.DocumentReference,
  update: Record<string, unknown>,
): Promise<void> {
  await projectRef
    .collection("decks")
    .doc(PROGRESS_DOC_ID)
    .set(
      {
        ...update,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
}
