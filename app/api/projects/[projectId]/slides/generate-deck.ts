import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, requireVerifiedToken } from "@/lib/firebase/api-auth";
import { refundQuota, reserveQuota } from "@/lib/auth/quota";
import { activateDeck } from "@/lib/projects/deck-store";
import { stripUndefined } from "@/lib/firebase/strip-undefined";
import { generateSlideDeck, SLIDE_BATCH_SIZE } from "@/lib/generation/slides";
import { getProjectRef, loadActiveOutline } from "@/lib/outline/store";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import { loadIntakeAndGaps } from "@/lib/outline/route-helpers";
import { type LayoutType } from "@/lib/validation/slide-schema";
import {
  type RouteContext,
  SLIDES_MAX_DURATION,
  loadDeckHistory,
  serializeDeckResponse,
  slidesErrorResponse,
} from "./deck-responses";
import { markSlideProgress } from "./generation-progress";

function mapOutlineLayoutToDeck(layout: string): LayoutType {
  const mapping: Record<string, LayoutType> = {
    Title: "Title",
    Agenda: "Agenda",
    Definition: "Definition",
    ConceptDiagram: "ConceptDiagram",
    FormulaExample: "WorkedExample",
    WorkedExample: "WorkedExample",
    ComparisonTable: "ComparisonTable",
    Flowchart: "ConceptDiagram",
    TwoColumn: "TwoColumn",
    Summary: "Summary",
    ExamQA: "ExamQA",
  };
  return mapping[layout] ?? "Definition";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function postHandler(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request, { checkRevoked: true });
    const uid = token.uid;
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    const activeOutline = await loadActiveOutline(projectRef);
    if (!activeOutline) {
      throw new ApiError("No active outline found. Generate one first.", 404);
    }
    if (activeOutline.raw.approved !== true) {
      throw new ApiError("Approve the outline before generating slides.", 403);
    }

    const { intake, gapAnswers } = await loadIntakeAndGaps(projectRef);
    if (!intake) {
      throw new ApiError(
        "No structured intake found. Complete the intake form first.",
        400,
      );
    }

    const outlineSlides = activeOutline.data.slides.map((slide) => ({
      ...slide,
      layoutType: mapOutlineLayoutToDeck(slide.layoutType),
    }));
    const totalSlides = outlineSlides.length;
    const totalBatches = Math.ceil(totalSlides / SLIDE_BATCH_SIZE);
    const startedAt = new Date().toISOString();
    let progressStarted = false;
    const reservation = await reserveQuota(uid, token, "ppt");
    const shouldRefund = reservation?.status !== "bypassed";
    const deadlineAt = createGenerationDeadline(SLIDES_MAX_DURATION, "slides");
    const requestId = getRequestId(request);

    try {
      await markSlideProgress(projectRef, {
        stage: "generating",
        slidesCompleted: 0,
        totalSlides,
        currentBatch: 0,
        totalBatches,
        startedAt,
        error: null,
      });
      progressStarted = true;

      const { deck, provider, model, passagesUsed, warnings } =
        await generateSlideDeck({
          uid,
          projectId,
          outline: {
            id: activeOutline.id,
            title: activeOutline.data.title,
            learningObjectives: activeOutline.data.learningObjectives,
            slides: outlineSlides,
          },
          intake,
          gapAnswers,
          deadlineAt,
          requestId,
          onProgress: async (update) => {
            await markSlideProgress(projectRef, { ...update });
          },
        });

      const versionRef = projectRef.collection("decks").doc();
      const versionId = versionRef.id;
      const now = new Date().toISOString();
      // Auto-fill clears optional fields by setting them to `undefined`, which
      // Firestore rejects. Strip those keys before adding server timestamps.
      const sanitizedDeck = stripUndefined(deck);
      const deckDoc = {
        ...sanitizedDeck,
        versionId,
        createdAt: FieldValue.serverTimestamp(),
      };
      const stored = await activateDeck(projectRef, versionId, deckDoc, {
        createVersion: true,
      });

      await markSlideProgress(projectRef, {
        stage: "completed",
        slidesCompleted: totalSlides,
        totalSlides,
        currentBatch: totalBatches,
        totalBatches,
        error: null,
      });

      const history = await loadDeckHistory(projectRef, { prune: true });

      return NextResponse.json(
        {
          deck: serializeDeckResponse(deck, versionId, stored.data, now),
          history,
          provider,
          model,
          passagesUsed,
          warnings,
          message:
            warnings.length > 0
              ? "Slide deck generated with outline fallback for some batches."
              : "Slide deck generated successfully.",
        },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      if (progressStarted) {
        try {
          await markSlideProgress(projectRef, {
            stage: "failed",
            error: errorMessage(error).slice(0, 800),
          });
        } catch (progressError) {
          console.error(
            JSON.stringify({
              event: "slide_progress_persist_failed",
              requestId,
              errorName:
                progressError instanceof Error
                  ? progressError.name
                  : typeof progressError,
            }),
          );
        }
      }
      if (shouldRefund) {
        try {
          await refundQuota(uid, "ppt");
        } catch (refundError) {
          console.error(
            JSON.stringify({
              event: "quota_refund_failed",
              action: "ppt",
              requestId,
              errorName:
                refundError instanceof Error
                  ? refundError.name
                  : typeof refundError,
            }),
          );
        }
      }
      throw error;
    }
  } catch (error) {
    return slidesErrorResponse(error);
  }
}
