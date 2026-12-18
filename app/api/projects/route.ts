import {
  deleteImagePrefix,
  projectImagePrefix,
} from "@/lib/images/slide-image-storage";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { toProjectSummary } from "@/lib/projects/dto";
import { createProjectRequestSchema } from "@/lib/validation/project-schema";

export async function GET(request: NextRequest) {
  try {
    const uid = await requireUserId(request);
    const db = getAdminDb();
    const snapshot = await db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .get();

    const projects = snapshot.docs
      .map((document) => toProjectSummary(document.id, document.data()))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

    return NextResponse.json({ projects });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const uid = await requireUserId(request);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const parsed = createProjectRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message ?? "Invalid project details.",
        400,
      );
    }

    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc();

    await projectRef.set({
      title: parsed.data.title,
      subject: parsed.data.subject,
      durationMinutes: parsed.data.durationMinutes,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const snapshot = await projectRef.get();
    return NextResponse.json(
      { project: toProjectSummary(projectRef.id, snapshot.data() ?? {}) },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const uid = await requireUserId(request);
    const projectId = request.nextUrl.searchParams.get("projectId");

    if (!projectId) {
      throw new ApiError("projectId is required.", 400);
    }

    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);
    const snapshot = await projectRef.get();

    if (!snapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    try {
      await deleteImagePrefix(projectImagePrefix(projectId));
    } catch (cleanupError) {
      console.error(
        JSON.stringify({
          event: "project_image_cleanup_failed",
          errorName:
            cleanupError instanceof Error ? cleanupError.name : typeof cleanupError,
        }),
      );
    }
    await db.recursiveDelete(projectRef);
    return NextResponse.json({ success: true, projectId });
  } catch (error) {
    return errorResponse(error);
  }
}
