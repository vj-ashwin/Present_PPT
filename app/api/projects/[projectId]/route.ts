import {
  deleteImagePrefix,
  projectImagePrefix,
} from "@/lib/images/slide-image-storage";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { toProjectSummary } from "@/lib/projects/dto";
import {
  CUSTOM_SLIDE_THEME_ID,
  findBuiltinTheme,
} from "@/lib/design/slide-themes";
import {
  SlideThemeSchema,
  updateProjectThemeSchema,
} from "@/lib/validation/theme-schema";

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

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("The request body must be valid JSON.", 400);
    }

    const parsed = updateProjectThemeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message ?? "Invalid theme request.",
        400,
      );
    }

    const projectRef = await getProjectRef(uid, projectId);
    const snapshot = await projectRef.get();

    if (!snapshot.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const data = snapshot.data() ?? {};
    const themeId = parsed.data.themeId;

    if (
      themeId !== CUSTOM_SLIDE_THEME_ID &&
      !findBuiltinTheme(themeId)
    ) {
      throw new ApiError("Unknown slide theme.", 400);
    }

    const updates: Record<string, unknown> = {
      slideThemeId: themeId,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (parsed.data.customTheme) {
      updates.customSlideTheme = parsed.data.customTheme;
    }

    if (themeId === CUSTOM_SLIDE_THEME_ID) {
      const existingTheme = SlideThemeSchema.safeParse(data.customSlideTheme);
      if (!parsed.data.customTheme && !existingTheme.success) {
        throw new ApiError(
          "Import a .pptx theme before selecting the custom theme.",
          400,
        );
      }
    }

    await projectRef.update(updates);
    const updated = await projectRef.get();

    return NextResponse.json({
      project: toProjectSummary(projectId, updated.data() ?? {}),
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
