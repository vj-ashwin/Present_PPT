import { errorBody } from "@/lib/api/error-body";
import { logActivity } from "@/lib/admin/logs";
import { NextResponse, type NextRequest } from "next/server";
import { invalidateAllChunkCaches } from "@/lib/retrieval/vector";
import {
  FieldValue,
  type DocumentReference,
  type Query,
} from "firebase-admin/firestore";
import type { ZodError } from "zod";
import {
  ApiError,
  errorResponse,
  requireUserId,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import {
  assertFreeActionEnabled,
  refundQuota,
  reserveQuota,
} from "@/lib/auth/quota";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import {
  BulkDeleteError,
  collectQueryReferences,
  deleteReferences,
} from "@/lib/firebase/bulk-delete";
import { getAdapters } from "@/lib/sources/registry";
import type { NormalizedChunk, SourceInput } from "@/lib/sources/types";
import { toSourceSummary } from "@/lib/projects/dto";
import type {
  SourceEmbeddingProvider,
  SourceType,
} from "@/lib/projects/types";
import {
  articleUrlSchema,
  fileIngestionFinalizeSchema,
  fileIngestionInitSchema,
  filePartFormSchema,
  youtubeUrlSchema,
  type FileIngestionFinalize,
} from "@/lib/validation/source-schema";
import { packVectors, vectorsPerPack } from "@/lib/retrieval/pack";
import {
  embedTexts,
  summarizeEmbeddingProviders,
  type EmbeddedText,
} from "@/lib/retrieval/embedding";
import {
  DIRECT_FILE_MAX_BYTES,
  FILE_PART_MAX_BYTES,
  MAX_SOURCE_REQUEST_BYTES,
  SOURCE_MAX_PARTS,
} from "@/lib/sources/upload-limits";

// Parsing and batch-embedding a full textbook can exceed one minute. Vercel
// clamps this to the plan limit; local development has no such limit.
export const maxDuration = 300;

// Chunk documents carry text only (vectors are packed separately), so large
// batches are safe. Independent commits run in parallel so a full textbook does
// not spend minutes in the saving stage.
const CHUNK_WRITE_MAX_DOCS = 200;
const CHUNK_WRITE_CONCURRENCY = 4;
const SOURCE_TYPES = new Set<SourceType>(["pdf", "docx", "pptx", "youtube", "article"]);
const EMBEDDING_PROVIDERS = new Set<SourceEmbeddingProvider>([
  "gemini",
  "nvidia",
  "mixed",
]);

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

type FilePartMeta = {
  partIndex: number;
  pageOffset?: number;
};

const FILE_SOURCE_TYPES = new Set<SourceType>(["pdf", "docx", "pptx"]);

function isFileSourceType(type: SourceType): type is "pdf" | "docx" | "pptx" {
  return FILE_SOURCE_TYPES.has(type);
}

function sourceTypeLabel(type: SourceType): string {
  if (type === "docx") return "DOCX";
  if (type === "pptx") return "PPTX";
  if (type === "pdf") return "PDF";
  return "Source";
}

function fileType(name: string): SourceType | null {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  if (extension === "pptx") return "pptx";
  return null;
}

function youTubeName(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname === "youtu.be") {
    return `YouTube video ${parsed.pathname.slice(1)}`;
  }
  return `YouTube video ${parsed.searchParams.get("v") ?? ""}`.trim();
}

function initialSourceName(type: SourceType, url: string | null): string {
  if (type === "youtube" && url) return youTubeName(url);
  if (type === "article" && url) return new URL(url).hostname;
  return "Untitled source";
}

function firstIssue(error: ZodError, fallback: string): string {
  return error.issues[0]?.message ?? fallback;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function storedEmbeddingProvider(
  value: unknown,
): SourceEmbeddingProvider | null {
  return typeof value === "string" &&
    EMBEDDING_PROVIDERS.has(value as SourceEmbeddingProvider)
    ? (value as SourceEmbeddingProvider)
    : null;
}

function mergeEmbeddingProviders(
  current: SourceEmbeddingProvider | null,
  next: SourceEmbeddingProvider | null,
): SourceEmbeddingProvider | null {
  if (!current) return next;
  if (!next) return current;
  return current === next ? current : "mixed";
}

/**
 * Chunk documents carry a 768-number `embedding` array, so a delete also removes
 * one index entry per element. BulkWriter is used instead of WriteBatch slicing
 * because Firestore's limit is bytes of transaction work, not write count.
 */
async function collectChunkReferences(
  projectRef: DocumentReference,
  sourceId: string,
  partIndex?: number,
): Promise<DocumentReference[]> {
  let query: Query = projectRef
    .collection("chunks")
    .where("sourceId", "==", sourceId);

  if (partIndex !== undefined) {
    query = query.where("partIndex", "==", partIndex);
  }

  // select() with no field list projects only __name__, so legacy inline
  // embeddings are never transferred to the serverless function.
  const chunkRefs = await collectQueryReferences(query.select());

  let packQuery: Query = projectRef
    .collection("embeddings")
    .where("sourceId", "==", sourceId);
  if (partIndex !== undefined) {
    packQuery = packQuery.where("partIndex", "==", partIndex);
  }
  const packRefs = await collectQueryReferences(packQuery.select());

  return [...chunkRefs, ...packRefs];
}

/**
 * Deletes every chunk whose `sourceId` matches, regardless of what the source
 * document claims. A failed multi-part upload can leave partial rows behind
 * while `chunkCount` still reads 0.
 */
async function deleteSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
): Promise<void> {
  const references = await collectChunkReferences(projectRef, sourceId);
  await deleteReferences(
    getAdminDb(),
    references,
    `chunks of source ${sourceId}`,
  );
}

async function deletePartChunks(
  projectRef: DocumentReference,
  sourceId: string,
  partIndex: number,
): Promise<void> {
  const references = await collectChunkReferences(
    projectRef,
    sourceId,
    partIndex,
  );
  await deleteReferences(
    getAdminDb(),
    references,
    `chunks of source ${sourceId} part ${partIndex}`,
  );
}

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

async function writeSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
  sourceType: SourceType,
  chunks: NormalizedChunk[],
  embedded: EmbeddedText[],
  onProgress?: (written: number) => void | Promise<void>,
  part?: FilePartMeta,
): Promise<void> {
  const db = getAdminDb();
  const chunksCollection = projectRef.collection("chunks");
  const packsCollection = projectRef.collection("embeddings");

  if (chunks.length !== embedded.length) {
    throw new Error("Embedding count did not match the parsed chunk count.");
  }

  // Vectors are stored apart from the text, packed into a few documents, so
  // retrieval never reads one document per chunk (see lib/retrieval/pack.ts).
  const rows = chunks.map((chunk, index) => {
    const embedding = embedded[index];
    if (!embedding) {
      throw new Error("Embedding count did not match the parsed chunk count.");
    }
    return { id: chunksCollection.doc().id, chunk, embedding };
  });

  const groups: Array<typeof rows> = [];
  for (let start = 0; start < rows.length; start += CHUNK_WRITE_MAX_DOCS) {
    groups.push(rows.slice(start, start + CHUNK_WRITE_MAX_DOCS));
  }

  let written = 0;

  for (
    let start = 0;
    start < groups.length;
    start += CHUNK_WRITE_CONCURRENCY
  ) {
    const round = groups.slice(start, start + CHUNK_WRITE_CONCURRENCY);

    const results = await Promise.allSettled(
      round.map(async (group) => {
        const batch = db.batch();

        for (const { id, chunk, embedding } of group) {
          batch.set(chunksCollection.doc(id), {
            sourceId,
            sourceType,
            text: chunk.text,
            location: chunk.location,
            headingPath: chunk.headingPath,
            packed: true,
            embeddingProvider: embedding.provider,
            embeddingModel: embedding.model,
            embeddingDimensions: embedding.dimensions,
            ...(part
              ? {
                  partIndex: part.partIndex,
                  ...(part.pageOffset !== undefined
                    ? { pageOffset: part.pageOffset }
                    : {}),
                }
              : {}),
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        await batch.commit();
      }),
    );

    const failure = results.find(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );
    if (failure) {
      throw failure.reason;
    }

    written += round.reduce((total, group) => total + group.length, 0);
    await onProgress?.(written);
  }

  const byModel = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.embedding.provider}|${row.embedding.model}|${row.embedding.dimensions}`;
    const list = byModel.get(key) ?? [];
    list.push(row);
    byModel.set(key, list);
  }

  const partKey = part?.partIndex ?? 0;
  let packNumber = 0;
  for (const list of byModel.values()) {
    const first = list[0].embedding;
    const per = vectorsPerPack(first.dimensions);
    for (let start = 0; start < list.length; start += per) {
      const slice = list.slice(start, start + per);
      await packsCollection.doc(`${sourceId}-p${partKey}-${packNumber}`).set({
        sourceId,
        partIndex: partKey,
        provider: first.provider,
        model: first.model,
        dimensions: first.dimensions,
        count: slice.length,
        chunkIds: slice.map((row) => row.id),
        data: packVectors(slice.map((row) => row.embedding.embedding)),
        createdAt: FieldValue.serverTimestamp(),
      });
      packNumber += 1;
    }
  }
}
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

async function findSourceByHash(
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

const DUPLICATE_MESSAGE = "This file is already a source in this project.";

async function handleJsonSourceAction(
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
      await reserveQuota(token.uid, token, "source");
      await duplicate.ref.update({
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
    await refundQuota(token.uid, "source");
    const fallbackPart = Math.min(partsCompleted + 1, Math.max(totalParts, 1));
    const message =
      action.error?.trim() ||
      `Part ${fallbackPart} of ${Math.max(totalParts, 1)} could not be processed.`;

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
    return NextResponse.json({
      ...errorBody(422, message, { retryable: true }),
      source: toSourceSummary(sourceRef.id, failedSnapshot.data() ?? {}),
    }, { status: 422 });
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

async function ingestFilePart(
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
    throw new ApiError(
      "pageOffset is required for PDF and PPTX parts.",
      400,
    );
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
                progress:
                  total > 0 ? Math.round((completed / total) * 100) : 0,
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

async function handleDirectSourceUpload(
  projectRef: DocumentReference,
  formData: FormData,
  token: import("firebase-admin/auth").DecodedIdToken,
): Promise<NextResponse> {
  let sourceRef: DocumentReference | undefined;

  try {
    const requestedSourceId = formData.get("sourceId");
    const existingSourceId =
      typeof requestedSourceId === "string" && requestedSourceId.length > 0
        ? requestedSourceId
        : null;

    let existingData: Record<string, unknown> | null = null;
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
        throw new ApiError("Only PDF, DOCX, and PPTX files are supported.", 400);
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
        throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid YouTube URL.", 400);
      }
      url = parsed.data;
    }

    if (type === "article") {
      if (!url) throw new ApiError("An article URL is required.", 400);
      const parsed = articleUrlSchema.safeParse(url);
      if (!parsed.success) {
        throw new ApiError(parsed.error.issues[0]?.message ?? "Invalid article URL.", 400);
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

    const name = file
      ? file.name
      : initialSourceName(type, url);

    const sourceId = sourceRef.id;
    const existingFileName =
      existingData && typeof existingData.fileName === "string"
        ? existingData.fileName
        : null;

    await sourceRef.set(
      {
        type,
        name,
        status: "processing",
        stage: "parsing",
        progress: 0,
        chunksCompleted: 0,
        totalChunks: 0,
        chunkCount: 0,
        chunksCount: 0,
        url: url ?? null,
        fileName: file?.name ?? existingFileName,
        error: null,
        embeddingProvider: null,
        totalParts: 1,
        partsCompleted: 0,
        ...(fileHash ? { fileHash } : {}),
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
              progress:
                total > 0 ? Math.round((completed / total) * 100) : 0,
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
    );

    const embeddingProvider = summarizeEmbeddingProviders(embedded);

    await sourceRef.update({
      stage: "saving",
      chunksCompleted: 0,
      totalChunks: embedded.length,
      progress: 0,
      embeddingProvider,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await deleteSourceChunks(projectRef, sourceId);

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
    );

    const finalName =
      type === "article"
        ? normalizedChunks[0]?.headingPath[0] ?? name
        : name;

    await sourceRef.update({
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

    const completed = await sourceRef.get();
    return NextResponse.json(
      { source: toSourceSummary(sourceId, completed.data() ?? {}) },
      { status: existingData ? 200 : 201 },
    );
  } catch (error) {
    if (error instanceof ApiError) {
      return errorResponse(error);
    }

    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "QUOTA_EXCEEDED" || error.code === "FREE_LIMIT_ZERO")
    ) {
      return errorResponse(error);
    }

    await refundQuota(token.uid, "source");

    const message =
      error instanceof Error
        ? error.message
        : "The source could not be processed.";

    console.error("Source ingestion failed:", error);

    if (sourceRef) {
      try {
        // Embeddings are written only after every chunk succeeds, but a partial
        // batch write can still leave rows behind. Remove them so a failed
        // source never pollutes retrieval.
        await deleteSourceChunks(projectRef, sourceRef.id);
      } catch (cleanupError) {
        console.error("Could not clean up partial source chunks:", cleanupError);
      }
    }

    if (sourceRef) {
      try {
        await sourceRef.update({
          status: "failed",
          stage: null,
          progress: 0,
          chunksCompleted: 0,
          totalChunks: 0,
          chunkCount: 0,
          chunksCount: 0,
          embeddingProvider: null,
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
    }

    return errorResponse(error, 422);
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;
    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);

    const projectSnapshot = await projectRef.get();
    if (!projectSnapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const snapshot = await projectRef.collection("sources").get();
    const sources = snapshot.docs
      .map((document) => toSourceSummary(document.id, document.data()))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

    return NextResponse.json(
      { sources },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

async function postHandler(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request);
    const uid = token.uid;
    const { projectId } = await context.params;
    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);

    const projectSnapshot = await projectRef.get();
    if (!projectSnapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("application/json")) {
      return await handleJsonSourceAction(request, projectRef, token);
    }

    const contentLength = Number(request.headers.get("content-length") ?? "");
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_SOURCE_REQUEST_BYTES
    ) {
      throw new ApiError(
        "Each upload request must stay below 4 MB. Large PDF, DOCX, and PPTX files are split automatically in the browser.",
        413,
      );
    }

    const formData = await request.formData();
    const parentSourceId = formData.get("parentSourceId");

    if (typeof parentSourceId === "string" && parentSourceId.trim().length > 0) {
      return await ingestFilePart(projectRef, formData, parentSourceId.trim(), token);
    }

    return await handleDirectSourceUpload(projectRef, formData, token);
  } catch (error) {
    return errorResponse(error);
  }
}

async function deleteHandler(request: NextRequest, context: RouteContext) {
  let sourceId: string | null = null;
  let stage = "request";

  try {
    const uid = await requireUserId(request);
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

    void logActivity({ uid, event: "source_removed", outcome: "ok", projectId });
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

async function withChunkCacheReset(
  uidSource: NextRequest,
  context: RouteContext,
  handler: (request: NextRequest, context: RouteContext) => Promise<Response>,
): Promise<Response> {
  const { projectId } = await context.params;
  try {
    return await handler(uidSource, context);
  } finally {
    invalidateAllChunkCaches(projectId);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  return withChunkCacheReset(request, context, postHandler);
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  return withChunkCacheReset(request, context, deleteHandler);
}
