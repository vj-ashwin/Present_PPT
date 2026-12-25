import { NextResponse, type NextRequest } from "next/server";
import { invalidateAllChunkCaches } from "@/lib/retrieval/vector";
import {
  ApiError,
  errorResponse,
  requireUserId,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { toSourceSummary } from "@/lib/projects/dto";
import { MAX_SOURCE_REQUEST_BYTES } from "@/lib/sources/upload-limits";
import type { RouteContext } from "./source-fields";
import { handleJsonSourceAction } from "./upload-session";
import { ingestFilePart } from "./ingest-part";
import { handleDirectSourceUpload } from "./direct-upload";
import { deleteHandler } from "./delete-source";

// Parsing and batch-embedding a full textbook can exceed one minute. Vercel
// clamps this to the plan limit; local development has no such limit.
export const maxDuration = 300;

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
    const token = await requireVerifiedToken(request, { checkRevoked: true });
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

    if (
      typeof parentSourceId === "string" &&
      parentSourceId.trim().length > 0
    ) {
      return await ingestFilePart(
        projectRef,
        formData,
        parentSourceId.trim(),
        token,
      );
    }

    return await handleDirectSourceUpload(projectRef, formData, token);
  } catch (error) {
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
