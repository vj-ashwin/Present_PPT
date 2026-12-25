import "server-only";

import { errorBody } from "@/lib/api/error-body";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { ApiError } from "@/lib/firebase/api-auth";
import {
  assertFreeActionEnabled,
  refundQuota,
  reserveQuota,
} from "@/lib/auth/quota";
import { getAdminDb } from "@/lib/firebase/admin";
import { toSourceSummary } from "@/lib/projects/dto";
import type { SourceType } from "@/lib/projects/types";
import {
  fileIngestionFinalizeSchema,
  fileIngestionInitSchema,
  type FileIngestionFinalize,
} from "@/lib/validation/source-schema";
import {
  SOURCE_TYPES,
  firstIssue,
  isFileSourceType,
  numberOr,
  sourceTypeLabel,
} from "./source-fields";

// An upload with no progress for this long is treated as abandoned (tab closed
// or connection lost), so the same file can resume it instead of being refused.
const STALE_PROCESSING_MS = 3 * 60 * 1000;

function isResumable(data: Record<string, unknown>): boolean {
  if (data.status === "failed") return true;
  if (data.status !== "processing") return false;
  const updated = data.updatedAt as { toMillis?: () => number } | undefined;
  const at = typeof updated?.toMillis === "function" ? updated.toMillis() : 0;
  return Date.now() - at > STALE_PROCESSING_MS;
}

export async function findSourceByHash(
  projectRef: DocumentReference,
  fileHash: string | undefined | null,
) {
  if (!fileHash || !/^[0-9a-f]{64}$/.test(fileHash)) return null;
  const snap = await projectRef
    .collection("sources")
    .where("fileHash", "==", fileHash)
    .limit(1)
    .get();
  const doc = snap.docs[0];
  return doc ? { ref: doc.ref, id: doc.id, data: doc.data() } : null;
}

export const DUPLICATE_MESSAGE =
  "This file is already a source in this project.";

export async function handleJsonSourceAction(
  request: NextRequest,
  projectRef: DocumentReference,
  token: import("firebase-admin/auth").DecodedIdToken,
): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError("The request body must be valid JSON.", 400);
  }

  const action =
    body && typeof body === "object" && "action" in body
      ? (body as { action?: unknown }).action
      : null;

  if (action === "init") {
    const parsed = fileIngestionInitSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        firstIssue(parsed.error, "Invalid file upload request."),
        400,
      );
    }

    const data = parsed.data;

    const duplicate = await findSourceByHash(projectRef, data.fileHash);
    if (duplicate) {
      const sameShape =
        duplicate.data.type === data.type &&
        numberOr(duplicate.data.totalParts, 0) === data.totalParts;
      if (!isResumable(duplicate.data) || !sameShape) {
        throw new ApiError(DUPLICATE_MESSAGE, 409);
      }
      // Resume: keep the parts already saved and continue after them.
      if (duplicate.data.quotaCharged === true) {
        await assertFreeActionEnabled(token.uid, token, "source");
      } else {
        await reserveQuota(token.uid, token, "source");
      }
      await duplicate.ref.update({
        quotaCharged: true,
        status: "processing",
        stage: "parsing",
        error: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const resumed = await duplicate.ref.get();
      return NextResponse.json(
        {
          source: toSourceSummary(duplicate.id, resumed.data() ?? {}),
          resumed: true,
        },
        { status: 200 },
      );
    }

    await reserveQuota(token.uid, token, "source");
    const sourceRef = projectRef.collection("sources").doc();

    await sourceRef.set({
      type: data.type,
      name: data.fileName,
      status: "processing",
      stage: "parsing",
      progress: 0,
      chunksCompleted: 0,
      totalChunks: 0,
      chunkCount: 0,
      chunksCount: 0,
      url: null,
      fileName: data.fileName,
      error: null,
      embeddingProvider: null,
      totalParts: data.totalParts,
      partsCompleted: 0,
      totalPages: data.totalPages ?? null,
      fileSize: data.fileSize,
      fileHash: data.fileHash ?? null,
      quotaCharged: true,
      startedAt: FieldValue.serverTimestamp(),
      embeddingStartedAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const snapshot = await sourceRef.get();
    return NextResponse.json(
      { source: toSourceSummary(sourceRef.id, snapshot.data() ?? {}) },
      { status: 201 },
    );
  }

  if (action === "finalize") {
    const parsed = fileIngestionFinalizeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        firstIssue(parsed.error, "Invalid file finalize request."),
        400,
      );
    }

    return finalizeFileSource(projectRef, parsed.data, token);
  }

  throw new ApiError("Unknown source action. Use init or finalize.", 400);
}

/**
 * Marks an upload failed and reports whether its credit should be returned.
 * The client asks for this, so the state is checked in a transaction: finished
 * sources are refused, and one charge can be refunded only once and only while
 * nothing was saved. A partly saved upload keeps its charge and resumes free.
 */
async function markUploadFailed(
  sourceRef: DocumentReference,
  message: string,
): Promise<boolean> {
  return getAdminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(sourceRef);
    if (!snapshot.exists) throw new ApiError("Source not found.", 404);
    const data = snapshot.data() ?? {};
    if (data.status === "ready") {
      throw new ApiError("This source is already finished.", 409);
    }

    const refund =
      data.quotaCharged === true && numberOr(data.partsCompleted, 0) === 0;
    transaction.update(sourceRef, {
      status: "failed",
      stage: null,
      progress: 0,
      chunksCompleted: 0,
      totalChunks: 0,
      error: message,
      ...(refund ? { quotaCharged: false } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return refund;
  });
}

async function finalizeFileSource(
  projectRef: DocumentReference,
  action: FileIngestionFinalize,
  token: import("firebase-admin/auth").DecodedIdToken,
): Promise<NextResponse> {
  const sourceRef = projectRef.collection("sources").doc(action.parentSourceId);
  const snapshot = await sourceRef.get();

  if (!snapshot.exists) {
    throw new ApiError("Source not found.", 404);
  }

  const data = snapshot.data() ?? {};
  const rawType = typeof data.type === "string" ? data.type : "";
  if (!SOURCE_TYPES.has(rawType as SourceType)) {
    throw new ApiError("This source type cannot be finalized from parts.", 409);
  }
  const type = rawType as SourceType;
  if (!isFileSourceType(type)) {
    throw new ApiError(
      "Only PDF, DOCX, and PPTX sources can be finalized from parts.",
      409,
    );
  }
  const label = sourceTypeLabel(type);

  const totalParts = numberOr(data.totalParts, 0);
  const partsCompleted = numberOr(data.partsCompleted, 0);

  if (action.status === "failed") {
    const fallbackPart = Math.min(partsCompleted + 1, Math.max(totalParts, 1));
    const message =
      action.error?.trim() ||
      `Part ${fallbackPart} of ${Math.max(totalParts, 1)} could not be processed.`;

    if (await markUploadFailed(sourceRef, message)) {
      await refundQuota(token.uid, "source");
    }

    const failedSnapshot = await sourceRef.get();
    return NextResponse.json(
      {
        ...errorBody(422, message, { retryable: true }),
        source: toSourceSummary(sourceRef.id, failedSnapshot.data() ?? {}),
      },
      { status: 422 },
    );
  }

  if (data.status === "ready") {
    return NextResponse.json({
      source: toSourceSummary(sourceRef.id, data),
    });
  }

  if (totalParts <= 0) {
    throw new ApiError(
      "This source was not initialized for split file upload.",
      409,
    );
  }

  if (partsCompleted < totalParts) {
    throw new ApiError(
      `Only ${partsCompleted} of ${totalParts} ${label} parts were uploaded. Upload the remaining parts before finalizing.`,
      409,
    );
  }

  const chunkCount = numberOr(data.chunkCount, 0);

  if (chunkCount <= 0) {
    const message =
      type === "pdf"
        ? "No extractable text was found in this PDF. Scanned PDFs need OCR, which is not enabled yet."
        : type === "docx"
          ? "No readable text was found in this DOCX file."
          : "No readable text was found in this PPTX file.";

    await sourceRef.update({
      status: "failed",
      stage: null,
      progress: 0,
      chunksCompleted: 0,
      totalChunks: 0,
      chunkCount: 0,
      chunksCount: 0,
      error: message,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const failedSnapshot = await sourceRef.get();
    return NextResponse.json(
      {
        ...errorBody(422, message, { retryable: true }),
        source: toSourceSummary(sourceRef.id, failedSnapshot.data() ?? {}),
      },
      { status: 422 },
    );
  }

  await sourceRef.update({
    status: "ready",
    stage: null,
    progress: 100,
    chunksCompleted: chunkCount,
    totalChunks: chunkCount,
    chunkCount,
    chunksCount: chunkCount,
    partsCompleted: totalParts,
    error: null,
    embeddingStartedAt: null,
    updatedAt: FieldValue.serverTimestamp(),
  });

  const completed = await sourceRef.get();
  return NextResponse.json({
    source: toSourceSummary(sourceRef.id, completed.data() ?? {}),
  });
}
