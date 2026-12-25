import "server-only";

import { errorBody } from "@/lib/api/error-body";
import { NextResponse } from "next/server";
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { ApiError, errorResponse } from "@/lib/firebase/api-auth";
import { refundQuota, reserveQuota } from "@/lib/auth/quota";
import { getAdminDb } from "@/lib/firebase/admin";
import { deleteReferences } from "@/lib/firebase/bulk-delete";
import { getAdapters } from "@/lib/sources/registry";
import type { NormalizedChunk, SourceInput } from "@/lib/sources/types";
import { toSourceSummary } from "@/lib/projects/dto";
import type { SourceType } from "@/lib/projects/types";
import {
  articleUrlSchema,
  youtubeUrlSchema,
} from "@/lib/validation/source-schema";
import {
  embedTexts,
  summarizeEmbeddingProviders,
} from "@/lib/retrieval/embedding";
import { DIRECT_FILE_MAX_BYTES } from "@/lib/sources/upload-limits";
import {
  SOURCE_TYPES,
  fileType,
  initialSourceName,
  numberOr,
} from "./source-fields";
import { DUPLICATE_MESSAGE, findSourceByHash } from "./upload-session";
import { collectChunkReferences, writeSourceChunks } from "./chunk-store";

export async function handleDirectSourceUpload(
  projectRef: DocumentReference,
  formData: FormData,
  token: import("firebase-admin/auth").DecodedIdToken,
): Promise<NextResponse> {
  let sourceRef: DocumentReference | undefined;
  let existingData: Record<string, unknown> | null = null;
  let reserved = false;
  const newRefs: DocumentReference[] = [];

  try {
    const requestedSourceId = formData.get("sourceId");
    const existingSourceId =
      typeof requestedSourceId === "string" && requestedSourceId.length > 0
        ? requestedSourceId
        : null;

    if (existingSourceId) {
      sourceRef = projectRef.collection("sources").doc(existingSourceId);
      const existingSnapshot = await sourceRef.get();
      if (!existingSnapshot.exists) {
        throw new ApiError("Source not found.", 404);
      }
      existingData = existingSnapshot.data() ?? {};
    } else {
      sourceRef = projectRef.collection("sources").doc();
    }

    const requestedType = formData.get("type");
    const rawType =
      typeof requestedType === "string" && requestedType.length > 0
        ? requestedType
        : null;
    const fileValue = formData.get("file");
    const file = fileValue instanceof File ? fileValue : null;
    const urlValue = formData.get("url");
    const suppliedUrl =
      typeof urlValue === "string" && urlValue.trim().length > 0
        ? urlValue.trim()
        : null;

    if (file && suppliedUrl) {
      throw new ApiError("Provide either a file or a URL, not both.", 400);
    }

    let type: SourceType | null = null;

    if (rawType) {
      if (!SOURCE_TYPES.has(rawType as SourceType)) {
        throw new ApiError(
          "Source type must be pdf, docx, pptx, youtube, or article.",
          400,
        );
      }
      type = rawType as SourceType;
    }

    const existingType =
      existingData && typeof existingData.type === "string"
        ? (existingData.type as SourceType)
        : null;

    if (!type && file) {
      type = fileType(file.name);
    }

    if (!type && existingType && SOURCE_TYPES.has(existingType)) {
      type = existingType;
    }

    if (!type) {
      throw new ApiError(
        "Could not determine the source type. Upload a PDF, DOCX, or PPTX file, or choose YouTube or Article.",
        400,
      );
    }

    if (!SOURCE_TYPES.has(type)) {
      throw new ApiError(
        "Source type must be pdf, docx, pptx, youtube, or article.",
        400,
      );
    }

    if (file && file.size === 0) {
      throw new ApiError("The uploaded file is empty.", 400);
    }

    if (file && file.size > DIRECT_FILE_MAX_BYTES) {
      throw new ApiError(
        "Direct uploads must be 3.5 MB or smaller. Large PDF, DOCX, and PPTX files are split automatically in the browser.",
        413,
      );
    }

    if (file) {
      const detected = fileType(file.name);
      if (!detected) {
        throw new ApiError(
          "Only PDF, DOCX, and PPTX files are supported.",
          400,
        );
      }
      if (detected !== type) {
        throw new ApiError(
          `The uploaded .${file.name.split(".").pop() ?? ""} file does not match the ${type} source type.`,
          400,
        );
      }
    }

    let url = suppliedUrl;

    if (!url && existingData && typeof existingData.url === "string") {
      url = existingData.url;
    }

    if (type === "youtube") {
      if (!url) throw new ApiError("A YouTube URL is required.", 400);
      const parsed = youtubeUrlSchema.safeParse(url);
      if (!parsed.success) {
        throw new ApiError(
          parsed.error.issues[0]?.message ?? "Invalid YouTube URL.",
          400,
        );
      }
      url = parsed.data;
    }

    if (type === "article") {
      if (!url) throw new ApiError("An article URL is required.", 400);
      const parsed = articleUrlSchema.safeParse(url);
      if (!parsed.success) {
        throw new ApiError(
          parsed.error.issues[0]?.message ?? "Invalid article URL.",
          400,
        );
      }
      url = parsed.data;
    }

    if (type !== "youtube" && type !== "article") {
      if (!file) {
        const existingFileName =
          existingData && typeof existingData.fileName === "string"
            ? existingData.fileName
            : null;

        if (!existingFileName) {
          throw new ApiError("A PDF, DOCX, or PPTX file is required.", 400);
        }

        throw new ApiError(
          `Upload ${existingFileName} again to reprocess it. Uploaded file contents are not stored on the server.`,
          409,
        );
      }
    }

    if (type !== "youtube" && type !== "article" && url) {
      throw new ApiError("File sources cannot include a URL.", 400);
    }

    const rawHash = formData.get("fileHash");
    const fileHash =
      file && typeof rawHash === "string" && /^[0-9a-f]{64}$/.test(rawHash)
        ? rawHash
        : null;
    if (fileHash && !existingData) {
      const duplicate = await findSourceByHash(projectRef, fileHash);
      if (duplicate) throw new ApiError(DUPLICATE_MESSAGE, 409);
    }

    await reserveQuota(token.uid, token, "source");
    reserved = true;

    const name = file ? file.name : initialSourceName(type, url);

    const sourceId = sourceRef.id;
    const existingFileName =
      existingData && typeof existingData.fileName === "string"
        ? existingData.fileName
        : null;

    // Stored content stays in use until its replacement is complete, so a
    // reprocess changes only the progress fields at first.
    const keepsContent = numberOr(existingData?.chunkCount, 0) > 0;
    const identity = {
      type,
      url: url ?? null,
      fileName: file?.name ?? existingFileName,
      totalParts: 1,
      ...(fileHash ? { fileHash } : {}),
    };

    await sourceRef.set(
      {
        ...(keepsContent
          ? {}
          : {
              ...identity,
              name,
              chunkCount: 0,
              chunksCount: 0,
              embeddingProvider: null,
              partsCompleted: 0,
            }),
        status: "processing",
        stage: "parsing",
        progress: 0,
        chunksCompleted: 0,
        totalChunks: 0,
        error: null,
        startedAt: FieldValue.serverTimestamp(),
        embeddingStartedAt: null,
        updatedAt: FieldValue.serverTimestamp(),
        ...(existingData ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true },
    );

    let chunks: NormalizedChunk[];

    if (file) {
      const adapters = getAdapters();
      const input = { type, file } as SourceInput;
      chunks = await adapters[type].ingest(input);
    } else {
      const adapters = getAdapters();
      const input = { type, url: url ?? "" } as SourceInput;
      chunks = await adapters[type].ingest(input);
    }

    const usableChunks = chunks.filter((chunk) => chunk.text.trim().length > 0);
    if (usableChunks.length === 0) {
      throw new Error(
        type === "pdf"
          ? "No extractable text was found in this PDF. Scanned PDFs need OCR, which is not enabled yet."
          : "The source did not produce any readable text.",
      );
    }

    await sourceRef.update({
      stage: "embedding",
      chunksCompleted: 0,
      totalChunks: usableChunks.length,
      progress: 0,
      embeddingStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const progressSourceRef = sourceRef;
    const embedded = await embedTexts(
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
            // A progress write failure must not abort a long embedding job;
            // the next batch will try to update the same fields again.
            console.error(
              "Could not update source embedding progress:",
              progressError,
            );
          }
        },
      },
      token.uid,
    );

    const embeddingProvider = summarizeEmbeddingProviders(embedded);

    await sourceRef.update({
      stage: "saving",
      chunksCompleted: 0,
      totalChunks: embedded.length,
      progress: 0,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const oldRefs = existingData
      ? await collectChunkReferences(projectRef, sourceId)
      : [];

    const normalizedChunks = usableChunks.map((chunk) => ({
      ...chunk,
      sourceId,
    }));
    await writeSourceChunks(
      projectRef,
      sourceId,
      type,
      normalizedChunks,
      embedded,
      async (written) => {
        try {
          await progressSourceRef.update({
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
            "Could not update source saving progress:",
            progressError,
          );
        }
      },
      undefined,
      newRefs,
    );

    const finalName =
      type === "article" ? (normalizedChunks[0]?.headingPath[0] ?? name) : name;

    await sourceRef.update({
      ...identity,
      name: finalName,
      status: "ready",
      stage: null,
      progress: 100,
      chunksCompleted: normalizedChunks.length,
      totalChunks: normalizedChunks.length,
      chunkCount: normalizedChunks.length,
      chunksCount: normalizedChunks.length,
      partsCompleted: 1,
      embeddingProvider,
      error: null,
      updatedAt: FieldValue.serverTimestamp(),
    });
    // From here the new content is live; a later error must not remove it.
    newRefs.length = 0;

    if (oldRefs.length > 0) {
      try {
        await deleteReferences(
          getAdminDb(),
          oldRefs,
          `replaced chunks of source ${sourceId}`,
        );
      } catch (cleanupError) {
        // Removing or reprocessing the source again clears any leftovers.
        console.error("Could not remove replaced source chunks:", cleanupError);
      }
    }

    const completed = await sourceRef.get();
    return NextResponse.json(
      { source: toSourceSummary(sourceId, completed.data() ?? {}) },
      { status: existingData ? 200 : 201 },
    );
  } catch (error) {
    // Rejected before any work started (bad input, quota, blocked account):
    // nothing was charged or written, so stored content must stay untouched.
    if (!reserved || !sourceRef) {
      return errorResponse(error);
    }

    await refundQuota(token.uid, "source");

    const reason =
      error instanceof Error
        ? error.message
        : "The source could not be processed.";

    console.error("Source ingestion failed:", error);

    try {
      // Only this run's rows are removed; earlier content is still in use.
      await deleteReferences(
        getAdminDb(),
        newRefs,
        `partial chunks of source ${sourceRef.id}`,
      );
    } catch (cleanupError) {
      console.error("Could not clean up partial source chunks:", cleanupError);
    }

    const savedChunks = numberOr(existingData?.chunkCount, 0);
    const wasReady = savedChunks > 0 && existingData?.status === "ready";
    const message = wasReady
      ? `Reprocessing failed, so the earlier version is still in use. ${reason}`
      : reason;

    try {
      await sourceRef.update({
        status: wasReady ? "ready" : "failed",
        stage: null,
        progress: wasReady ? 100 : 0,
        chunksCompleted: wasReady ? savedChunks : 0,
        totalChunks: wasReady ? savedChunks : 0,
        ...(savedChunks > 0
          ? {}
          : { chunkCount: 0, chunksCount: 0, embeddingProvider: null }),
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
      console.error("Could not mark source as failed:", updateError);
    }

    return errorResponse(error, 422);
  }
}
