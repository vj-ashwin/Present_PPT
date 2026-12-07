import { NextResponse, type NextRequest } from "next/server";
import {
  FieldValue,
  type DocumentReference,
} from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { getAdapters } from "@/lib/sources/registry";
import type { NormalizedChunk, SourceInput } from "@/lib/sources/types";
import { toSourceSummary } from "@/lib/projects/dto";
import type { SourceType } from "@/lib/projects/types";
import { articleUrlSchema, youtubeUrlSchema } from "@/lib/validation/source-schema";
import { embedTexts, EMBEDDING_CONFIG } from "@/lib/retrieval/gemini-embeddings";

// Parsing + embedding a large PDF or a long YouTube transcript can exceed the
// platform default, so allow the full Hobby function limit.
export const maxDuration = 60;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const CHUNK_BATCH_SIZE = 400;
const SOURCE_TYPES = new Set<SourceType>(["pdf", "docx", "pptx", "youtube", "article"]);

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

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

async function deleteSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
): Promise<void> {
  const db = getAdminDb();
  const snapshot = await projectRef
    .collection("chunks")
    .where("sourceId", "==", sourceId)
    .get();

  for (let start = 0; start < snapshot.docs.length; start += CHUNK_BATCH_SIZE) {
    const batch = db.batch();
    for (const document of snapshot.docs.slice(start, start + CHUNK_BATCH_SIZE)) {
      batch.delete(document.ref);
    }
    await batch.commit();
  }
}

async function writeSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
  sourceType: SourceType,
  chunks: NormalizedChunk[],
  embeddings: number[][],
): Promise<void> {
  const db = getAdminDb();
  const chunksCollection = projectRef.collection("chunks");

  for (let start = 0; start < chunks.length; start += CHUNK_BATCH_SIZE) {
    const batch = db.batch();
    const end = Math.min(start + CHUNK_BATCH_SIZE, chunks.length);

    for (let index = start; index < end; index += 1) {
      const chunk = chunks[index];
      const embedding = embeddings[index];
      batch.set(chunksCollection.doc(), {
        sourceId,
        sourceType,
        text: chunk.text,
        location: chunk.location,
        headingPath: chunk.headingPath,
        embedding,
        embeddingModel: EMBEDDING_CONFIG.model,
        embeddingDimensions: EMBEDDING_CONFIG.dimensions,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    await batch.commit();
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

    return NextResponse.json({ sources });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  let sourceRef: DocumentReference | undefined;
  let projectRef: DocumentReference | undefined;

  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;
    const db = getAdminDb();
    projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);

    const projectSnapshot = await projectRef.get();
    if (!projectSnapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const contentLength = Number(request.headers.get("content-length") ?? "");
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_FILE_BYTES + 1024 * 1024
    ) {
      throw new ApiError("Files must be 10 MB or smaller.", 413);
    }

    const formData = await request.formData();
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

    if (file && file.size > MAX_FILE_BYTES) {
      throw new ApiError("Files must be 10 MB or smaller.", 413);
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
        progress: 0,
        chunkCount: 0,
        url: url ?? null,
        fileName: file?.name ?? existingFileName,
        error: null,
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
      throw new Error("The source did not produce any readable text.");
    }

    const embeddings = await embedTexts(usableChunks.map((chunk) => chunk.text));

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
      embeddings,
    );

    const finalName =
      type === "article"
        ? normalizedChunks[0]?.headingPath[0] ?? name
        : name;

    await sourceRef.update({
      name: finalName,
      status: "ready",
      progress: 100,
      chunkCount: normalizedChunks.length,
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

    const message =
      error instanceof Error
        ? error.message
        : "The source could not be processed.";

    console.error("Source ingestion failed:", error);

    if (sourceRef && projectRef) {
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
          progress: 0,
          chunkCount: 0,
          error: message,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const failedSnapshot = await sourceRef.get();
        return NextResponse.json(
          {
            error: message,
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

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;
    const sourceId = request.nextUrl.searchParams.get("sourceId");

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

    if (!snapshot.exists) {
      throw new ApiError("Source not found.", 404);
    }

    await deleteSourceChunks(projectRef, sourceId);
    await sourceRef.delete();

    return NextResponse.json({ success: true, sourceId });
  } catch (error) {
    return errorResponse(error);
  }
}
