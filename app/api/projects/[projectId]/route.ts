import { NextResponse, type NextRequest } from "next/server";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { toProjectSummary } from "@/lib/projects/dto";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

async function getProjectRef(uid: string, projectId: string) {
  const db = getAdminDb();
  return db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;
    const snapshot = await (await getProjectRef(uid, projectId)).get();

    if (!snapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    return NextResponse.json({
      project: toProjectSummary(snapshot.id, snapshot.data() ?? {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;
    const projectRef = await getProjectRef(uid, projectId);
    const snapshot = await projectRef.get();

    if (!snapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const db = getAdminDb();
    await db.recursiveDelete(projectRef);
    return NextResponse.json({ success: true, projectId });
  } catch (error) {
    return errorResponse(error);
  }
}
