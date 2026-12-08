import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, errorResponse, requireUserId } from "@/lib/firebase/api-auth";
import { getAdminDb } from "@/lib/firebase/admin";
import { generateOutline } from "@/lib/generation/outline";
import { OutlineSchema, type Outline } from "@/lib/validation/outline-schema";
import type { TeacherIntake, GapAnswer } from "@/lib/validation/intake-schema";

export const maxDuration = 120;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

async function getProjectRef(uid: string, projectId: string) {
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

  return projectRef;
}

async function loadIntakeAndGaps(projectRef: FirebaseFirestore.DocumentReference): Promise<{
  intake: TeacherIntake | null;
  gapAnswers: GapAnswer[];
}> {
  const [intakeSnap, gapsSnap] = await Promise.all([
    projectRef.collection("intake").doc("answers").get(),
    projectRef.collection("intake").doc("gaps").get(),
  ]);

  let intake: TeacherIntake | null = null;
  let gapAnswers: GapAnswer[] = [];

  if (intakeSnap.exists) {
    const data = intakeSnap.data();
    if (data) {
      // The saved intake already matches TeacherIntakeSchema
      intake = data as TeacherIntake;
    }
  }

  if (gapsSnap.exists) {
    const data = gapsSnap.data();
    if (data && Array.isArray((data as { questions?: unknown }).questions)) {
      gapAnswers = (data as { questions?: GapAnswer[] }).questions ?? [];
    }
  }

  return { intake, gapAnswers };
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);
    const db = getAdminDb();

    // Load active outline
    const outlineSnap = await projectRef.collection("outlines").doc("active").get();

    // Load version history (most recent first, limit 20)
    const historySnap = await projectRef
      .collection("outlines")
      .orderBy("createdAt", "desc")
      .limit(20)
      .get();

    const history = historySnap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        title: data.title,
        slideCount: data.slides?.length ?? 0,
        approved: data.approved ?? false,
        createdAt: data.createdAt?.toDate?.()?.toISOString() ?? data.createdAt ?? "",
        generationProvider: data.generationProvider ?? null,
        generationModel: data.generationModel ?? null,
      };
    });

    return NextResponse.json(
      {
        outline: outlineSnap.exists ? outlineSnap.data() : null,
        history,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    // Load intake and gaps
    const { intake, gapAnswers } = await loadIntakeAndGaps(projectRef);

    if (!intake) {
      throw new ApiError(
        "No structured intake found. Complete the intake form first.",
        400,
      );
    }

    // Determine topic (unit/chapter or subject)
    const topic = intake.context.unitOrChapter?.trim() || intake.context.subject.trim();

    if (!topic) {
      throw new ApiError("No topic specified in intake.", 400);
    }

    // Generate outline
    const outline = await generateOutline({
      uid,
      projectId,
      intake,
      gapAnswers,
      topic,
    });

    // Save as new version and set as active
    const outlineId = `outline-${Date.now()}`;
    const outlineDoc = {
      ...outline,
      id: outlineId,
      approved: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const batch = getAdminDb().batch();
    batch.set(projectRef.collection("outlines").doc(outlineId), outlineDoc);
    batch.set(projectRef.collection("outlines").doc("active"), outlineDoc);
    await batch.commit();

    return NextResponse.json(
      { outline: outlineDoc, message: "Outline generated successfully." },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);
    const db = getAdminDb();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";

    // Load current active outline
    const activeSnap = await projectRef.collection("outlines").doc("active").get();
    if (!activeSnap.exists) {
      throw new ApiError("No active outline found. Generate one first.", 404);
    }

    const currentOutline = activeSnap.data() as Outline & { id: string; approved?: boolean };

    if (action === "approve") {
      // Mark the current outline as approved
      const approvedOutline = { ...currentOutline, approved: true, updatedAt: FieldValue.serverTimestamp() };
      
      const batch = db.batch();
      batch.set(projectRef.collection("outlines").doc(currentOutline.id), approvedOutline);
      batch.set(projectRef.collection("outlines").doc("active"), approvedOutline);
      await batch.commit();

      return NextResponse.json(
        { outline: approvedOutline, message: "Outline approved. Slides tab unlocked." },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "save-edits") {
      // Save teacher's manual edits to the outline
      const edits = payload.outline;
      if (!edits || typeof edits !== "object") {
        throw new ApiError("Edits must include a valid outline object.", 400);
      }

      // Validate the edited outline
      const parsed = OutlineSchema.safeParse(edits);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue?.path.join(".");
        throw new ApiError(
          issue
            ? field
              ? `${field}: ${issue.message}`
              : issue.message
            : "Invalid outline data.",
          400,
        );
      }

      // Preserve the original ID and approval status
      const updatedOutline = {
        ...parsed.data,
        id: currentOutline.id,
        approved: currentOutline.approved ?? false,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      batch.set(projectRef.collection("outlines").doc(currentOutline.id), updatedOutline);
      batch.set(projectRef.collection("outlines").doc("active"), updatedOutline);
      await batch.commit();

      return NextResponse.json(
        { outline: updatedOutline, message: "Outline edits saved." },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "load-version") {
      const versionId = typeof payload.versionId === "string" ? payload.versionId : "";
      if (!versionId) {
        throw new ApiError("versionId is required for load-version.", 400);
      }

      const versionSnap = await projectRef.collection("outlines").doc(versionId).get();
      if (!versionSnap.exists) {
        throw new ApiError("Version not found.", 404);
      }

      const versionData = versionSnap.data() as Outline & { id: string; approved?: boolean };

      // Set this version as the active outline (without changing its approval status)
      const activeOutline = { ...versionData, updatedAt: FieldValue.serverTimestamp() };
      const batch = db.batch();
      batch.set(projectRef.collection("outlines").doc("active"), activeOutline);
      await batch.commit();

      return NextResponse.json(
        { outline: activeOutline, message: "Version loaded as active outline." },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "regenerate") {
      // Regenerate outline from current intake
      const { intake, gapAnswers } = await loadIntakeAndGaps(projectRef);
      
      if (!intake) {
        throw new ApiError("No structured intake found. Complete the intake form first.", 400);
      }

      const topic = intake.context.unitOrChapter?.trim() || intake.context.subject.trim();
      if (!topic) {
        throw new ApiError("No topic specified in intake.", 400);
      }

      const outline = await generateOutline({
        uid,
        projectId,
        intake,
        gapAnswers,
        topic,
      });

      const outlineId = `outline-${Date.now()}`;
      const outlineDoc = {
        ...outline,
        id: outlineId,
        approved: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      batch.set(projectRef.collection("outlines").doc(outlineId), outlineDoc);
      batch.set(projectRef.collection("outlines").doc("active"), outlineDoc);
      await batch.commit();

      return NextResponse.json(
        { outline: outlineDoc, message: "Outline regenerated." },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    }

    throw new ApiError(
      "Unknown action. Use 'approve', 'save-edits', 'load-version', or 'regenerate'.",
      400,
    );
  } catch (error) {
    return errorResponse(error);
  }
}