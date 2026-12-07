import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { embedQuery } from "@/lib/retrieval/embedding";
import { searchChunks } from "@/lib/retrieval/vector";
import { detectGaps, type GapDetectionResult } from "@/lib/generation/gap-detector";
import { TeacherIntakeSchema } from "@/lib/validation/intake-schema";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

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

    const projectSnap = await projectRef.get();
    if (!projectSnap.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const intakeSnap = await projectRef.collection("intake").doc("answers").get();
    const gapsSnap = await projectRef.collection("intake").doc("gaps").get();

    return NextResponse.json({
      intake: intakeSnap.exists ? intakeSnap.data() : null,
      gaps: gapsSnap.exists ? gapsSnap.data() : null,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);

    const projectSnap = await projectRef.get();
    if (!projectSnap.exists) {
      throw new ApiError("Project not found.", 404);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const parsed = TeacherIntakeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        parsed.error.issues[0]?.message ?? "Invalid intake data.",
        400,
      );
    }

    const intakeDoc = projectRef.collection("intake").doc("answers");
    await intakeDoc.set(
      {
        ...parsed.data,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return NextResponse.json({
      success: true,
      intake: parsed.data,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const db = getAdminDb();
    const projectRef = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId);

    const projectSnap = await projectRef.get();
    if (!projectSnap.exists) {
      throw new ApiError("Project not found.", 404);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const action = (body as Record<string, unknown>)?.action;

    if (action === "detect-gaps") {
      const topic = (body as Record<string, unknown>)?.topic;
      if (!topic || typeof topic !== "string") {
        throw new ApiError("Topic is required for gap detection.", 400);
      }

      const queryEmbedding = await embedQuery(topic);
      const chunks = await searchChunks({
        projectId,
        uid,
        queryEmbedding,
        topK: 15,
        minScore: 0.2,
      });

      if (chunks.length === 0) {
        const emptyResult: GapDetectionResult = {
          questions: [],
          summary: "No relevant source material found for this topic.",
        };
        await projectRef
          .collection("intake")
          .doc("gaps")
          .set(emptyResult, { merge: true });
        return NextResponse.json({ gaps: emptyResult });
      }

      const gapResult = await detectGaps(topic, chunks);
      await projectRef
        .collection("intake")
        .doc("gaps")
        .set(gapResult, { merge: true });

      return NextResponse.json({ gaps: gapResult });
    }

    if (action === "clear-gaps") {
      await projectRef.collection("intake").doc("gaps").delete();
      return NextResponse.json({ gaps: null });
    }

    throw new ApiError("Unknown action. Use 'detect-gaps' or 'clear-gaps'.", 400);
  } catch (error) {
    return errorResponse(error);
  }
}