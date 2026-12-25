import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { toProjectSummary } from "@/lib/projects/dto";
import { enforceRateLimit } from "@/lib/security/rate-limit";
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
    enforceRateLimit("createProject", uid);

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
