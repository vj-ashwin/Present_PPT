import "server-only";

import { FieldValue } from "firebase-admin/firestore";
import { ApiError } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { OutlineSchema, type Outline } from "@/lib/validation/outline-schema";

export const ACTIVE_OUTLINE_ID = "active";

export interface ActiveOutline {
  id: string;
  data: Outline;
  raw: Record<string, unknown>;
}

export async function getProjectRef(uid: string, projectId: string) {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new ApiError("Project not found.", 404);
  }

  return projectRef;
}

export async function loadActiveOutline(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<ActiveOutline | null> {
  const snapshot = await projectRef
    .collection("outlines")
    .doc(ACTIVE_OUTLINE_ID)
    .get();

  if (!snapshot.exists) return null;

  const raw = snapshot.data() ?? {};
  const id =
    typeof raw.id === "string" && raw.id.trim() ? raw.id : ACTIVE_OUTLINE_ID;

  // Keep document metadata out of schema validation.
  const parsed = OutlineSchema.safeParse({
    title: raw.title,
    learningObjectives: raw.learningObjectives,
    slides: raw.slides,
  });

  if (!parsed.success) {
    throw new ApiError(
      "The active outline is invalid. Regenerate it before editing.",
      422,
    );
  }

  return { id, data: parsed.data, raw };
}

export async function saveActiveOutline(
  projectRef: FirebaseFirestore.DocumentReference,
  outline: Outline,
  outlineId: string,
  raw: Record<string, unknown>,
): Promise<void> {
  const batch = getAdminDb().batch();
  const document = {
    ...raw,
    ...outline,
    id: outlineId,
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (outlineId !== ACTIVE_OUTLINE_ID) {
    batch.set(projectRef.collection("outlines").doc(outlineId), document);
  }
  batch.set(projectRef.collection("outlines").doc(ACTIVE_OUTLINE_ID), document);

  await batch.commit();
}

export function toIsoString(value: unknown): string | null {
  if (typeof value === "string") {
    return value || null;
  }

  if (!value || typeof value !== "object") {
    return null;
  }

  const timestamp = value as {
    toDate?: () => Date;
    _seconds?: number;
    seconds?: number;
  };

  if (typeof timestamp.toDate === "function") {
    try {
      const date = timestamp.toDate();
      if (date instanceof Date && !Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    } catch {
      return null;
    }
  }

  const seconds = timestamp._seconds ?? timestamp.seconds;
  if (typeof seconds === "number") {
    return new Date(seconds * 1000).toISOString();
  }

  return null;
}

/**
 * Builds the outline payload the client expects: validated outline fields plus
 * version metadata. Firestore timestamp sentinels are replaced with ISO
 * strings so `JSON.stringify` cannot turn them into `{}`.
 */
export function serializeOutlineResponse(
  outline: Outline,
  id: string,
  raw: Record<string, unknown>,
  updatedAt = new Date().toISOString(),
): Record<string, unknown> {
  return {
    ...outline,
    id,
    approved: raw.approved === true,
    createdAt: toIsoString(raw.createdAt) ?? updatedAt,
    updatedAt,
    generationProvider:
      typeof raw.generationProvider === "string"
        ? raw.generationProvider
        : null,
    generationModel:
      typeof raw.generationModel === "string" ? raw.generationModel : null,
  };
}
