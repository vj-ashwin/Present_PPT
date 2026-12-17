import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import {
  ApiError,
  errorResponse,
  requireUserId,
  requireVerifiedToken,
} from "@/lib/firebase/api-auth";
import { refundQuota, reserveQuota } from "@/lib/auth/quota";
import { getAdminDb } from "@/lib/firebase/admin";
import { stripUndefined } from "@/lib/firebase/strip-undefined";
import { generateOutline } from "@/lib/generation/outline";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import {
  OutlineSchema,
  repairOutline,
  type Outline,
} from "@/lib/validation/outline-schema";
import type { TeacherIntake, GapAnswer } from "@/lib/validation/intake-schema";

export const maxDuration = 120;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

const ACTIVE_OUTLINE_ID = "active";
const HISTORY_LIMIT = 20;

interface OutlineVersionSummary {
  id: string;
  title: string;
  slideCount: number;
  approved: boolean;
  createdAt: string;
  generationProvider: string | null;
  generationModel: string | null;
}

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

/**
 * Firestore Timestamps (and serverTimestamp() sentinels) cannot be returned
 * straight from a route handler: `JSON.stringify` turns the sentinel into `{}`
 * and the client then stores an unusable `updatedAt`. Convert every timestamp
 * field to an ISO string before it leaves the server.
 */
function toIsoString(value: unknown): string | null {
  if (typeof value === "string") {
    return value || null;
  }

  if (!value || typeof value !== "object") {
    return null;
  }

  const timestamp = value as {
    toDate?: () => Date;
    _seconds?: number;
    seconds?: number;
  };

  if (typeof timestamp.toDate === "function") {
    try {
      const date = timestamp.toDate();
      if (date instanceof Date && !Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    } catch {
      return null;
    }
  }

  const seconds = timestamp._seconds ?? timestamp.seconds;
  if (typeof seconds === "number") {
    return new Date(seconds * 1000).toISOString();
  }

  return null;
}

function serializeOutline(
  data: Record<string, unknown>,
  id: string,
  fallbackNow = new Date().toISOString(),
): Record<string, unknown> {
  return {
    ...data,
    id,
    approved: data.approved === true,
    createdAt: toIsoString(data.createdAt) ?? fallbackNow,
    updatedAt: toIsoString(data.updatedAt) ?? fallbackNow,
  };
}

async function loadOutlineHistory(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<OutlineVersionSummary[]> {
  // `outlines/active` is a pointer copy of the currently selected version, not
  // a version of its own. It must never appear in History, otherwise the list
  // shows the same outline twice with the same server timestamp.
  const snapshot = await projectRef
    .collection("outlines")
    .orderBy("createdAt", "desc")
    .limit(HISTORY_LIMIT + 1)
    .get();

  return snapshot.docs
    .filter((doc) => doc.id !== ACTIVE_OUTLINE_ID)
    .slice(0, HISTORY_LIMIT)
    .map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        title: typeof data.title === "string" ? data.title : "Untitled outline",
        slideCount: Array.isArray(data.slides) ? data.slides.length : 0,
        approved: data.approved === true,
        createdAt: toIsoString(data.createdAt) ?? "",
        generationProvider:
          typeof data.generationProvider === "string"
            ? data.generationProvider
            : null,
        generationModel:
          typeof data.generationModel === "string"
            ? data.generationModel
            : null,
      };
    });
}

async function loadActiveOutline(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const snapshot = await projectRef
    .collection("outlines")
    .doc(ACTIVE_OUTLINE_ID)
    .get();

  if (!snapshot.exists) {
    return null;
  }

  const raw = snapshot.data() ?? {};

  // Saved outlines written before the layout enum was tightened may still use
  // legacy labels. Normalize them on read so the client always receives a
  // valid outline instead of showing "No outline yet".
  const repaired = OutlineSchema.safeParse(repairOutline({ ...raw }));
  const data: Record<string, unknown> = repaired.success
    ? stripUndefined({ ...raw, ...repaired.data })
    : raw;

  const dataId =
    typeof data.id === "string" && data.id.trim()
      ? data.id
      : ACTIVE_OUTLINE_ID;

  return { id: dataId, data };
}

function readOutlineId(payload: Record<string, unknown>): string {
  const outlineId =
    typeof payload.outlineId === "string" ? payload.outlineId.trim() : "";
  const versionId =
    typeof payload.versionId === "string" ? payload.versionId.trim() : "";

  return outlineId || versionId;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    const [active, history] = await Promise.all([
      loadActiveOutline(projectRef),
      loadOutlineHistory(projectRef),
    ]);

    return NextResponse.json(
      {
        outline: active ? serializeOutline(active.data, active.id) : null,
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
    const token = await requireVerifiedToken(request);
    const uid = token.uid;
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

    const reservation = await reserveQuota(uid, token, "outline");
    const shouldRefund = reservation?.status !== "bypassed";
    const deadlineAt = createGenerationDeadline(maxDuration, "outline");
    const requestId = getRequestId(request);

    // Generation, validation, persistence, and history reload all belong to
    // the reserved outline credit; any failure in this span refunds it.
    let outline: Awaited<ReturnType<typeof generateOutline>>;
    let versionRef: FirebaseFirestore.DocumentReference;
    let outlineId: string;
    let now: string;
    let outlineDoc: Record<string, unknown>;
    let history: Awaited<ReturnType<typeof loadOutlineHistory>>;

    try {
      outline = await generateOutline({
        uid,
        projectId,
        intake,
        gapAnswers,
        topic,
        deadlineAt,
        requestId,
      });

      // Firestore auto-IDs guarantee every generation gets a distinct document
      // even if two regenerations land in the same millisecond.
      versionRef = projectRef.collection("outlines").doc();
      outlineId = versionRef.id;
      now = new Date().toISOString();
      outlineDoc = {
        ...stripUndefined(outline),
        id: outlineId,
        approved: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = getAdminDb().batch();
      batch.set(versionRef, outlineDoc);
      batch.set(projectRef.collection("outlines").doc(ACTIVE_OUTLINE_ID), outlineDoc);
      await batch.commit();

      history = await loadOutlineHistory(projectRef);
    } catch (error) {
      if (shouldRefund) {
        try {
          await refundQuota(uid, "outline");
        } catch (refundError) {
          console.error(
            JSON.stringify({
              event: "quota_refund_failed",
              action: "outline",
              requestId,
              errorName:
                refundError instanceof Error ? refundError.name : typeof refundError,
            }),
          );
        }
      }
      throw error;
    }

    return NextResponse.json(
      {
        outline: serializeOutline(outlineDoc, outlineId, now),
        history,
        message: "Outline generated successfully.",
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request);
    const uid = token.uid;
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

    if (action === "approve" || action === "save-edits") {
      const active = await loadActiveOutline(projectRef);
      if (!active) {
        throw new ApiError("No active outline found. Generate one first.", 404);
      }

      const currentOutline = active.data as Outline & {
        id?: string;
        approved?: boolean;
      };

      let updatedOutline: Record<string, unknown>;

      if (action === "approve") {
        updatedOutline = {
          ...active.data,
          id: active.id,
          approved: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
      } else {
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

        updatedOutline = {
          // Keep document metadata (generation provider, model, and any other
          // fields) while replacing the validated outline content.
          ...active.data,
          ...parsed.data,
          id: active.id,
          approved: currentOutline.approved === true,
          createdAt: active.data.createdAt ?? FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
      }

      const batch = db.batch();
      if (active.id !== ACTIVE_OUTLINE_ID) {
        batch.set(
          projectRef.collection("outlines").doc(active.id),
          updatedOutline,
        );
      }
      batch.set(
        projectRef.collection("outlines").doc(ACTIVE_OUTLINE_ID),
        updatedOutline,
      );
      await batch.commit();

      const history = await loadOutlineHistory(projectRef);

      return NextResponse.json(
        {
          outline: serializeOutline(updatedOutline, active.id),
          history,
          message:
            action === "approve"
              ? "Outline approved. Slides tab unlocked."
              : "Outline edits saved.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "load-version") {
      const outlineId = readOutlineId(payload);
      if (!outlineId) {
        throw new ApiError("outlineId is required for load-version.", 400);
      }

      if (outlineId === ACTIVE_OUTLINE_ID) {
        throw new ApiError(
          "Choose a saved outline version, not the active pointer.",
          400,
        );
      }

      const versionSnap = await projectRef
        .collection("outlines")
        .doc(outlineId)
        .get();

      if (!versionSnap.exists) {
        throw new ApiError("Outline version not found.", 404);
      }

      const versionData = versionSnap.data() ?? {};

      // Normalize legacy layout names before validating so old saved versions
      // remain loadable. The version document itself is left untouched.
      const repairedVersion = repairOutline({ ...versionData });
      const parsedVersion = OutlineSchema.safeParse(repairedVersion);
      if (!parsedVersion.success) {
        throw new ApiError("The selected outline version is invalid.", 422);
      }
      const normalizedVersion = {
        ...versionData,
        ...parsedVersion.data,
        id: outlineId,
      };

      // Make this version the active one without touching the version document
      // itself, so its approval state and history entry stay intact.
      await projectRef
        .collection("outlines")
        .doc(ACTIVE_OUTLINE_ID)
        .set({
          ...stripUndefined(normalizedVersion),
          updatedAt: FieldValue.serverTimestamp(),
        });

      const history = await loadOutlineHistory(projectRef);

      return NextResponse.json(
        {
          outline: serializeOutline(normalizedVersion, outlineId),
          history,
          message: "Version loaded as active outline.",
        },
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

      const reservation = await reserveQuota(uid, token, "outline");
      const shouldRefund = reservation?.status !== "bypassed";
      const deadlineAt = createGenerationDeadline(maxDuration, "outline");
      const requestId = getRequestId(request);

      let outlineDoc: Record<string, unknown>;
      let outlineId: string;
      let now: string;
      let history: Awaited<ReturnType<typeof loadOutlineHistory>>;

      try {
        const outline = await generateOutline({
          uid,
          projectId,
          intake,
          gapAnswers,
          topic,
          deadlineAt,
          requestId,
        });

        const versionRef = projectRef.collection("outlines").doc();
        outlineId = versionRef.id;
        now = new Date().toISOString();
        outlineDoc = {
          ...stripUndefined(outline),
          id: outlineId,
          approved: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        const batch = db.batch();
        batch.set(versionRef, outlineDoc);
        batch.set(projectRef.collection("outlines").doc(ACTIVE_OUTLINE_ID), outlineDoc);
        await batch.commit();

        history = await loadOutlineHistory(projectRef);
      } catch (error) {
        if (shouldRefund) {
          try {
            await refundQuota(uid, "outline");
          } catch (refundError) {
            console.error(
              JSON.stringify({
                event: "quota_refund_failed",
                action: "outline",
                requestId,
                errorName:
                  refundError instanceof Error ? refundError.name : typeof refundError,
              }),
            );
          }
        }
        throw error;
      }

      return NextResponse.json(
        {
          outline: serializeOutline(outlineDoc, outlineId, now),
          history,
          message: "Outline regenerated.",
        },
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
