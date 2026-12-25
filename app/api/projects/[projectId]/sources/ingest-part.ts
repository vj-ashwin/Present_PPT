import "server-only";

import { errorBody } from "@/lib/api/error-body";
import { NextResponse } from "next/server";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { ApiError } from "@/lib/firebase/api-auth";
import { assertFreeActionEnabled } from "@/lib/auth/quota";
import { getAdapters } from "@/lib/sources/registry";
import { toSourceSummary } from "@/lib/projects/dto";
import type { SourceEmbeddingProvider, SourceType } from "@/lib/projects/types";
import { filePartFormSchema } from "@/lib/validation/source-schema";
import {
  embedTexts,
  summarizeEmbeddingProviders,
  type EmbeddedText,
} from "@/lib/retrieval/embedding";
import {
  FILE_PART_MAX_BYTES,
  SOURCE_MAX_PARTS,
} from "@/lib/sources/upload-limits";
import {
  SOURCE_TYPES,
  fileType,
  firstIssue,
  isFileSourceType,
  mergeEmbeddingProviders,
  numberOr,
  sourceTypeLabel,
  storedEmbeddingProvider,
} from "./source-fields";
import { deletePartChunks, writeSourceChunks } from "./chunk-store";

export async function ingestFilePart(
  projectRef: DocumentReference,
  formData: FormData,
  parentSourceId: string,
  token: import("firebase-admin/auth").DecodedIdToken,
): Promise<NextResponse> {
  const uid = token.uid;
  const rawPartIndex = formData.get("partIndex");
  const rawPageOffset = formData.get("pageOffset");

  if (typeof rawPartIndex !== "string") {
    throw new ApiError("partIndex is required for split file parts.", 400);
  }

  const parsed = filePartFormSchema.safeParse({
    parentSourceId,
    partIndex: rawPartIndex,
    pageOffset: typeof rawPageOffset === "string" ? rawPageOffset : undefined,
  });

  if (!parsed.success) {
    throw new ApiError(
      firstIssue(parsed.error, "Invalid file part metadata."),
      400,
    );
  }

  const { partIndex, pageOffset } = parsed.data;

  if (partIndex > SOURCE_MAX_PARTS) {
    throw new ApiError(
      `This file needs more than ${SOURCE_MAX_PARTS} parts. Try a smaller file.`,
      413,
    );
  }

  const fileValue = formData.get("file");
  const file = fileValue instanceof File ? fileValue : null;

  if (!file) {
    throw new ApiError("A file part is required.", 400);
  }
  if (file.size === 0) {
    throw new ApiError("The uploaded file part is empty.", 400);
  }
  if (file.size > FILE_PART_MAX_BYTES) {
    throw new ApiError(
      "Each file part must be 3.5 MB or smaller. Split the file again in the browser.",
      413,
    );
  }

  const partType = fileType(file.name);
  if (!partType) {
    throw new ApiError("File parts must be .pdf, .docx, or .pptx files.", 400);
  }

  const sourceRef = projectRef.collection("sources").doc(parentSourceId);
  const snapshot = await sourceRef.get();

  if (!snapshot.exists) {
    throw new ApiError("Source not found.", 404);
  }

  const sourceData = snapshot.data() ?? {};
  const rawSourceType =
    typeof sourceData.type === "string" ? sourceData.type : "";
  if (!SOURCE_TYPES.has(rawSourceType as SourceType)) {
    throw new ApiError("This source cannot be uploaded in parts.", 409);
  }
  const sourceType = rawSourceType as SourceType;
  if (!isFileSourceType(sourceType)) {
    throw new ApiError("Only file sources can be uploaded in parts.", 409);
  }
  if (sourceType !== partType) {
    throw new ApiError(
      `This ${sourceTypeLabel(sourceType)} upload expects .${sourceType} parts.`,
      409,
    );
  }
  if (sourceType !== "docx" && typeof rawPageOffset !== "string") {
    throw new ApiError("pageOffset is required for PDF and PPTX parts.", 400);
  }
  const label = sourceTypeLabel(sourceType);

  const totalParts = numberOr(sourceData.totalParts, 0);
  const partsCompleted = numberOr(sourceData.partsCompleted, 0);

  if (totalParts <= 0) {
    throw new ApiError(
      "This source was not initialized for split file upload.",
      409,
    );
  }
  if (partIndex > totalParts) {
    throw new ApiError(
      `Part ${partIndex} is outside this ${totalParts}-part upload.`,
      400,
    );
  }
  if (partIndex > partsCompleted + 1) {
    throw new ApiError(
      `Upload part ${partsCompleted + 1} next; parts must arrive in order.`,
      409,
    );
  }

  if (partIndex <= partsCompleted || sourceData.status === "ready") {
    return NextResponse.json({
      source: toSourceSummary(sourceRef.id, sourceData),
    });
  }

  if (sourceData.status === "failed") {
    throw new ApiError(
      `This ${label} upload already failed. Start the upload again.`,
      409,
    );
  }

  // A source initialized before a zero-limit shutdown must not keep reaching
  // adapters or shared embeddings through later part uploads.
  await assertFreeActionEnabled(uid, token, "source");

  try {
    await sourceRef.update({
      status: "processing",
      stage: "parsing",
      error: null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    // A retried part may have left rows behind from a failed write. Clearing
    // this part first keeps retries idempotent without touching earlier parts.
    await deletePartChunks(projectRef, sourceRef.id, partIndex);

    const adapters = getAdapters();
    const chunks =
      sourceType === "pdf"
        ? await adapters.pdf.ingest({ type: "pdf", file, pageOffset })
        : sourceType === "pptx"
          ? await adapters.pptx.ingest({ type: "pptx", file, pageOffset })
          : await adapters.docx.ingest({ type: "docx", file });
    const usableChunks = chunks.filter((chunk) => chunk.text.trim().length > 0);

    let embedded: EmbeddedText[] = [];
    let partProvider: SourceEmbeddingProvider | null = null;

    if (usableChunks.length > 0) {
      await sourceRef.update({
        stage: "embedding",
        chunksCompleted: 0,
        totalChunks: usableChunks.length,
        progress: 0,
        embeddingStartedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const progressSourceRef = sourceRef;
      embedded = await embedTexts(
        usableChunks.map((chunk) => chunk.text),
        {
          onProgress: async ({ completed, total }) => {
            try {
              await progressSourceRef.update({
                stage: "embedding",
                chunksCompleted: completed,
                totalChunks: total,
                progress: total > 0 ? Math.round((completed / total) * 100) : 0,
                updatedAt: FieldValue.serverTimestamp(),
              });
            } catch (progressError) {
              // Progress writes are diagnostics; the next batch retries them.
              console.error(
                `Could not update ${label} part embedding progress:`,
                progressError,
              );
            }
          },
        },
        uid,
      );

      partProvider = summarizeEmbeddingProviders(embedded);

      await sourceRef.update({
        stage: "saving",
        chunksCompleted: 0,
        totalChunks: embedded.length,
        progress: 0,
        embeddingProvider: mergeEmbeddingProviders(
          storedEmbeddingProvider(sourceData.embeddingProvider),
          partProvider,
        ),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const normalizedChunks = usableChunks.map((chunk) => ({
      ...chunk,
      sourceId: sourceRef.id,
    }));

    if (normalizedChunks.length > 0) {
      await writeSourceChunks(
        projectRef,
        sourceRef.id,
        sourceType,
        normalizedChunks,
        embedded,
        async (written) => {
          try {
            await sourceRef.update({
              chunksCompleted: written,
              totalChunks: embedded.length,
              progress:
                embedded.length > 0
                  ? Math.round((written / embedded.length) * 100)
                  : 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          } catch (progressError) {
            console.error(
              `Could not update ${label} part saving progress:`,
              progressError,
            );
          }
        },
        {
          partIndex,
          ...(sourceType === "docx" ? {} : { pageOffset }),
        },
      );
    }

    const previousChunkCount = numberOr(sourceData.chunkCount, 0);
    const nextChunkCount = previousChunkCount + normalizedChunks.length;

    await sourceRef.update({
      status: "processing",
      stage: "parsing",
      progress: Math.round((partIndex / totalParts) * 100),
      chunksCompleted: 0,
      totalChunks: 0,
      chunkCount: nextChunkCount,
      chunksCount: nextChunkCount,
      partsCompleted: partIndex,
      embeddingProvider: mergeEmbeddingProviders(
        storedEmbeddingProvider(sourceData.embeddingProvider),
        partProvider,
      ),
      error: null,
      embeddingStartedAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const updated = await sourceRef.get();
    return NextResponse.json({
      source: toSourceSummary(sourceRef.id, updated.data() ?? {}),
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    const baseMessage =
      error instanceof Error
        ? error.message
        : `The ${label} part could not be processed.`;
    const message =
      partsCompleted > 0
        ? `Part ${partIndex} of ${totalParts} failed: ${baseMessage} Parts 1-${partsCompleted} are saved; choose the same file to resume.`
        : baseMessage;

    console.error(
      `${label} part ${partIndex} failed for source ${sourceRef.id}:`,
      error,
    );

    try {
      await deletePartChunks(projectRef, sourceRef.id, partIndex);
    } catch (cleanupError) {
      console.error(
        `Could not clean up failed ${label} part chunks:`,
        cleanupError,
      );
    }

    try {
      await sourceRef.update({
        status: "failed",
        stage: null,
        progress: 0,
        chunksCompleted: 0,
        totalChunks: 0,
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
    } catch (updateError) {
      console.error(
        `Could not mark ${label} part source as failed:`,
        updateError,
      );
      throw error;
    }
  }
}
