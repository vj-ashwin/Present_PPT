import "server-only";

import { errorBody } from "@/lib/api/error-body";
import { logActivity } from "@/lib/admin/logs";
import { NextResponse, type NextRequest } from "next/server";
import { type DocumentReference } from "firebase-admin/firestore";
import {
  ApiError,
  errorResponse,
  requireUserId,
} from "@/lib/firebase/api-auth";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { BulkDeleteError, deleteReferences } from "@/lib/firebase/bulk-delete";
import type { RouteContext } from "./source-fields";
import { deleteSourceChunks } from "./chunk-store";

type StorageTarget = {
  path: string;
  bucket?: string;
};

const STORAGE_PATH_FIELDS = [
  "storagePath",
  "storageObjectPath",
  "objectPath",
  "filePath",
  "gcsPath",
  "blobPath",
] as const;

function collectStorageTargets(
  data: Record<string, unknown>,
  targets: Map<string, StorageTarget>,
): void {
  const bucket =
    typeof data.storageBucket === "string" && data.storageBucket.trim()
      ? data.storageBucket.trim()
      : undefined;

  for (const field of STORAGE_PATH_FIELDS) {
    const value = data[field];
    if (typeof value !== "string") continue;

    const trimmed = value.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith("gs://")) {
      const withoutScheme = trimmed.slice(5);
      const slash = withoutScheme.indexOf("/");
      if (slash > 0 && slash < withoutScheme.length - 1) {
        const parsedBucket = withoutScheme.slice(0, slash);
        const parsedPath = withoutScheme.slice(slash + 1);
        targets.set(`${parsedBucket}/${parsedPath}`, {
          bucket: parsedBucket,
          path: parsedPath,
        });
      }
      continue;
    }

    targets.set(`${bucket ?? ""}/${trimmed}`, {
      path: trimmed,
      ...(bucket ? { bucket } : {}),
    });
  }
}

function isStorageNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const candidate = error as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
  };

  return (
    candidate.code === 404 ||
    candidate.code === "404" ||
    candidate.code === "storage/object-not-found" ||
    candidate.status === 404 ||
    candidate.status === "404" ||
    candidate.statusCode === 404 ||
    candidate.statusCode === "404" ||
    (typeof candidate.message === "string" &&
      /storage\/object-not-found|object-not-found|\b404\b/i.test(
        candidate.message,
      ))
  );
}

async function deleteStorageTargets(
  targets: Map<string, StorageTarget>,
): Promise<void> {
  for (const target of targets.values()) {
    try {
      const storage = getAdminStorage();
      const bucket = target.bucket
        ? storage.bucket(target.bucket)
        : storage.bucket();
      await bucket.file(target.path).delete({ ignoreNotFound: true });
    } catch (error) {
      if (isStorageNotFoundError(error)) continue;
      // Storage cleanup must never block removing the source metadata.
      console.error("Could not delete source storage object:", error);
    }
  }
}

async function deleteSourcePartRecords(
  projectRef: DocumentReference,
  sourceRef: DocumentReference,
  sourceId: string,
  storageTargets: Map<string, StorageTarget>,
): Promise<void> {
  const sourceParts = await sourceRef
    .collection("parts")
    .select("storageBucket", ...STORAGE_PATH_FIELDS)
    .get();
  for (const document of sourceParts.docs) {
    collectStorageTargets(document.data(), storageTargets);
  }

  // Older/partial uploads may store part records in a project-level collection.
  const projectParts = await projectRef
    .collection("parts")
    .where("sourceId", "==", sourceId)
    .select("storageBucket", ...STORAGE_PATH_FIELDS)
    .get();
  for (const document of projectParts.docs) {
    collectStorageTargets(document.data(), storageTargets);
  }

  await deleteReferences(
    getAdminDb(),
    [...sourceParts.docs, ...projectParts.docs].map((document) => document.ref),
    `part records of source ${sourceId}`,
  );
}

export async function deleteHandler(
  request: NextRequest,
  context: RouteContext,
) {
  let sourceId: string | null = null;
  let stage = "request";

  try {
    const uid = await requireUserId(request, { checkRevoked: true });
    const { projectId } = await context.params;
    sourceId = request.nextUrl.searchParams.get("sourceId");

    if (!sourceId) {
      throw new ApiError("sourceId is required.", 400);
    }

    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);
    const sourceRef = projectRef.collection("sources").doc(sourceId);
    const snapshot = await sourceRef.get();
    const storageTargets = new Map<string, StorageTarget>();
    if (snapshot.exists) {
      collectStorageTargets(snapshot.data() ?? {}, storageTargets);
    }

    // Order matters: every step is idempotent and the source document is
    // removed last, so a partial failure leaves the row in place and the user
    // can retry by clicking Remove again.
    stage = "chunks";
    await deleteSourceChunks(projectRef, sourceId);

    stage = "parts";
    await deleteSourcePartRecords(
      projectRef,
      sourceRef,
      sourceId,
      storageTargets,
    );

    stage = "storage";
    await deleteStorageTargets(storageTargets);

    stage = "source";
    await sourceRef.delete();

    void logActivity({
      uid,
      event: "source_removed",
      outcome: "ok",
      projectId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof BulkDeleteError) {
      console.error("[sources] delete incomplete", {
        sourceId,
        stage,
        label: error.label,
        failures: error.failures.length,
        sample: error.failures.slice(0, 3),
      });

      return NextResponse.json(
        {
          ...errorBody(
            500,
            "The source could not be removed completely. Some items were already deleted. Click Remove again to finish.",
            { code: "SOURCE_DELETE_INCOMPLETE", retryable: true },
          ),
        },
        { status: 500 },
      );
    }

    if (error instanceof ApiError) {
      return errorResponse(error);
    }

    console.error("[sources] delete failed", { sourceId, stage, error });
    return errorResponse(error);
  }
}
