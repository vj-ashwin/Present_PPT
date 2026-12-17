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
import { embedQueryForProviders } from "@/lib/retrieval/embedding";
import {
  getProjectEmbeddingProviders,
  searchChunks,
} from "@/lib/retrieval/vector";
import { detectGaps } from "@/lib/generation/gap-detector";
import { isTypedProviderError } from "@/lib/generation/errors";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import {
  TeacherIntakeSchema,
  type GapDetectionResult,
} from "@/lib/validation/intake-schema";

// Gap detection performs an embedding call plus an LLM call, so allow the full
// Hobby-plan function limit.
export const maxDuration = 60;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

function hasKeys(value: object | undefined): boolean {
  return Boolean(value && Object.keys(value).length > 0);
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

    const projectSnap = await projectRef.get();
    if (!projectSnap.exists) {
      throw new ApiError("Project not found.", 404);
    }

    const intakeSnap = await projectRef.collection("intake").doc("answers").get();
    const gapsSnap = await projectRef.collection("intake").doc("gaps").get();

    return NextResponse.json(
      {
        intake: intakeSnap.exists ? intakeSnap.data() : null,
        gaps: gapsSnap.exists ? gapsSnap.data() : null,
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
      const issue = parsed.error.issues[0];
      const field = issue?.path.join(".");
      throw new ApiError(
        issue
          ? field
            ? `${field}: ${issue.message}`
            : issue.message
          : "Invalid intake data.",
        400,
      );
    }

    const intake = parsed.data;
    const document = stripUndefined({
      context: intake.context,
      ...(hasKeys(intake.audience) ? { audience: intake.audience } : {}),
      ...(hasKeys(intake.style) ? { style: intake.style } : {}),
      ...(hasKeys(intake.examFocus) ? { examFocus: intake.examFocus } : {}),
      ...(intake.gapAnswers?.length
        ? { gapAnswers: intake.gapAnswers }
        : {}),
    });

    // Overwrite rather than merge: clearing an optional field must actually
    // remove it from the saved intake.
    await projectRef
      .collection("intake")
      .doc("answers")
      .set({
        ...document,
        updatedAt: FieldValue.serverTimestamp(),
      });

    return NextResponse.json(
      { success: true, intake: document },
      { headers: { "Cache-Control": "no-store" } },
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

    const payload =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};
    const action = payload.action;

    if (action === "detect-gaps") {
      const topic =
        typeof payload.topic === "string" ? payload.topic.trim() : "";

      if (!topic) {
        throw new ApiError(
          "Enter a topic or unit/chapter before detecting gaps.",
          400,
        );
      }

      if (topic.length > 300) {
        throw new ApiError("Topic must be 300 characters or fewer.", 400);
      }

      const requestId = getRequestId(request);
      const deadlineAt = createGenerationDeadline(maxDuration, "intake");

      // Reserve/block before embedding or retrieval so zero-limit free users
      // never reach a shared provider key.
      const reservation = await reserveQuota(uid, token, "aiCall");
      const shouldRefund = reservation?.status !== "bypassed";
      let refunded = false;
      const refundAiCall = async () => {
        if (!shouldRefund || refunded) return;
        refunded = true;
        try {
          await refundQuota(uid, "aiCall");
        } catch (refundError) {
          console.error(
            JSON.stringify({
              event: "quota_refund_failed",
              action: "aiCall",
              requestId,
              errorName:
                refundError instanceof Error ? refundError.name : typeof refundError,
            }),
          );
        }
      };

      try {
        let queryEmbeddings: Awaited<
          ReturnType<typeof embedQueryForProviders>
        >;
        try {
          const providers = await getProjectEmbeddingProviders(uid, projectId);
          queryEmbeddings = await embedQueryForProviders(topic, providers, uid);
        } catch (error) {
          if (isTypedProviderError(error)) throw error;
          console.error(
            JSON.stringify({
              event: "query_embedding_failed",
              requestId,
            }),
          );
          throw new ApiError(
            error instanceof Error
              ? error.message
              : "The topic could not be embedded.",
            502,
          );
        }

        let chunks: Awaited<ReturnType<typeof searchChunks>>;
        try {
          chunks = await searchChunks({
            projectId,
            uid,
            queryEmbeddings,
            topK: 15,
            minScore: 0.2,
          });
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "source_retrieval_failed",
              requestId,
              errorName: error instanceof Error ? error.name : typeof error,
            }),
          );
          throw new ApiError(
            "The project sources could not be searched. Try again.",
            500,
          );
        }

        if (chunks.length === 0) {
          // No LLM call happens on the empty path; return the embedding-only
          // reservation so behavior matches the previous billing semantics.
          await refundAiCall();
          const emptyResult: GapDetectionResult = {
            questions: [],
            summary: "No relevant source material found for this topic.",
          };
          await projectRef
            .collection("intake")
            .doc("gaps")
            .set({
              ...emptyResult,
              updatedAt: FieldValue.serverTimestamp(),
            });
          return NextResponse.json(
            { gaps: emptyResult },
            { headers: { "Cache-Control": "no-store" } },
          );
        }

        let gapResult: GapDetectionResult;
        try {
          gapResult = await detectGaps(topic, chunks, uid, {
            deadlineAt,
            requestId,
          });

          await projectRef
            .collection("intake")
            .doc("gaps")
            .set({
              ...stripUndefined(gapResult),
              updatedAt: FieldValue.serverTimestamp(),
            });
        } catch (error) {
          if (isTypedProviderError(error)) throw error;
          console.error(
            JSON.stringify({
              event: "gap_detection_failed",
              requestId,
              errorName: error instanceof Error ? error.name : typeof error,
            }),
          );
          throw new ApiError(
            error instanceof Error ? error.message : "Gap detection failed.",
            502,
          );
        }

        return NextResponse.json(
          { gaps: gapResult },
          { headers: { "Cache-Control": "no-store" } },
        );
      } catch (error) {
        await refundAiCall();
        throw error;
      }
    }

    if (action === "clear-gaps") {
      await projectRef.collection("intake").doc("gaps").delete();
      return NextResponse.json(
        { gaps: null },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    throw new ApiError(
      "Unknown action. Use 'detect-gaps' or 'clear-gaps'.",
      400,
    );
  } catch (error) {
    return errorResponse(error);
  }
}
