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
import {
  attachDisplayUrls,
  deleteImagePrefix,
  slideImagePrefix,
} from "@/lib/images/slide-image-storage";
import { stripUndefined } from "@/lib/firebase/strip-undefined";
import {
  generateSlideDeck,
  regenerateSlide,
  SLIDE_BATCH_SIZE,
} from "@/lib/generation/slides";
import { loadActiveOutline } from "@/lib/outline/store";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import { loadIntakeAndGaps } from "@/lib/outline/route-helpers";
import {
  getChunksBySourceIds,
  type RetrievedChunk,
} from "@/lib/retrieval/vector";
import { selectPassagesForCitations } from "@/lib/retrieval/citations";
import {
  SlideDeckSchema,
  type SlideDeck,
  type Slide,
  type LayoutType,
} from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";

// Batched generation makes up to four sequential provider calls. Hobby-plan
// deployments may clamp this, but the route should not cut off a valid run.
export const maxDuration = 300;

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

const ACTIVE_DECK_ID = "active";
const PROGRESS_DOC_ID = "progress";
const DECK_HISTORY_LIMIT = 20;

interface DeckVersionSummary {
  versionId: string;
  title: string;
  slideCount: number;
  createdAt: string;
  generationProvider: string | null;
  generationModel: string | null;
}

interface SourcePassageResponse {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: string | null;
  location: RetrievedChunk["location"];
  headingPath: string[];
  text: string;
}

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

function toIsoString(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  if (!value || typeof value !== "object") return null;
  const ts = value as { toDate?: () => Date; _seconds?: number; seconds?: number };
  if (typeof ts.toDate === "function") {
    try {
      const date = ts.toDate();
      if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
    } catch {
      // Fall through to the raw seconds representation.
    }
  }
  const seconds = ts._seconds ?? ts.seconds;
  if (typeof seconds === "number") return new Date(seconds * 1000).toISOString();
  return null;
}

async function loadActiveDeck(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{ versionId: string; data: Record<string, unknown> } | null> {
  const snapshot = await projectRef.collection("decks").doc(ACTIVE_DECK_ID).get();
  if (!snapshot.exists) return null;
  const data = snapshot.data() ?? {};
  const versionId =
    typeof data.versionId === "string" && data.versionId.trim()
      ? data.versionId
      : ACTIVE_DECK_ID;
  return { versionId, data };
}

async function loadDeckHistory(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<DeckVersionSummary[]> {
  // The progress document has no createdAt, so the orderBy query excludes it.
  const snapshot = await projectRef
    .collection("decks")
    .orderBy("createdAt", "desc")
    .limit(DECK_HISTORY_LIMIT + 1)
    .get();

  return snapshot.docs
    .filter((doc) => doc.id !== ACTIVE_DECK_ID)
    .slice(0, DECK_HISTORY_LIMIT)
    .map((doc) => {
      const data = doc.data();
      return {
        versionId: doc.id,
        title: typeof data.title === "string" ? data.title : "Untitled deck",
        slideCount: Array.isArray(data.slides) ? data.slides.length : 0,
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

function serializeDeckResponse(
  deck: SlideDeck,
  versionId: string,
  raw: Record<string, unknown>,
  updatedAt = new Date().toISOString(),
): Record<string, unknown> {
  return {
    ...deck,
    versionId,
    createdAt: toIsoString(raw.createdAt) ?? updatedAt,
    updatedAt,
    generationProvider:
      typeof raw.generationProvider === "string"
        ? raw.generationProvider
        : null,
    generationModel:
      typeof raw.generationModel === "string" ? raw.generationModel : null,
  };
}

function toSlideProgress(
  raw: Record<string, unknown> | undefined,
): SlideGenerationProgress | null {
  if (!raw) return null;

  if (
    raw.stage !== "generating" &&
    raw.stage !== "saving" &&
    raw.stage !== "completed" &&
    raw.stage !== "failed"
  ) {
    return null;
  }

  const count = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.floor(value))
      : 0;

  return {
    stage: raw.stage,
    slidesCompleted: count(raw.slidesCompleted),
    totalSlides: count(raw.totalSlides),
    currentBatch: count(raw.currentBatch),
    totalBatches: count(raw.totalBatches),
    startedAt: toIsoString(raw.startedAt),
    updatedAt: toIsoString(raw.updatedAt),
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

async function loadSlideProgress(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<SlideGenerationProgress | null> {
  const snapshot = await projectRef.collection("decks").doc(PROGRESS_DOC_ID).get();
  if (!snapshot.exists) return null;
  return toSlideProgress(snapshot.data());
}

async function markSlideProgress(
  projectRef: FirebaseFirestore.DocumentReference,
  update: Record<string, unknown>,
): Promise<void> {
  await projectRef
    .collection("decks")
    .doc(PROGRESS_DOC_ID)
    .set(
      {
        ...update,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
}

/**
 * Writes the active deck and its history version in one batch. Both docs keep
 * their createdAt/provider metadata; only updatedAt is refreshed.
 */
async function persistActiveDeck(
  projectRef: FirebaseFirestore.DocumentReference,
  activeVersionId: string,
  deck: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const db = getAdminDb();
  const updatedDeck = { ...deck, updatedAt: FieldValue.serverTimestamp() };

  const batch = db.batch();
  if (activeVersionId !== ACTIVE_DECK_ID) {
    batch.set(projectRef.collection("decks").doc(activeVersionId), updatedDeck);
  }
  batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), {
    ...updatedDeck,
    versionId: activeVersionId,
  });
  await batch.commit();

  return updatedDeck;
}

function slidesErrorResponse(error: unknown): NextResponse {
  // Shared handler maps busy providers to 503 and invalid keys to 400 with one
  // structured log line instead of dumping stacks or leaking raw failures.
  return errorResponse(error);
}

async function loadValidatedActiveDeck(
  projectRef: FirebaseFirestore.DocumentReference,
): Promise<{
  versionId: string;
  raw: Record<string, unknown>;
  deck: SlideDeck;
} | null> {
  const active = await loadActiveDeck(projectRef);
  if (!active) return null;

  const parsed = SlideDeckSchema.safeParse(active.data);
  if (!parsed.success) {
    throw new ApiError(
      "The active deck is invalid. Generate it again before editing.",
      422,
    );
  }

  return {
    versionId: active.versionId,
    raw: active.data,
    deck: {
      ...active.data,
      ...parsed.data,
      versionId: active.versionId,
    } as SlideDeck,
  };
}

async function getHandler(request: NextRequest, context: RouteContext) {
  try {
    const uid = await requireUserId(request);
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    if (request.nextUrl.searchParams.get("progress") === "1") {
      return NextResponse.json(
        { progress: await loadSlideProgress(projectRef) },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const slideId = request.nextUrl.searchParams.get("slideId");
    if (slideId) {
      const active = await loadValidatedActiveDeck(projectRef);
      if (!active) {
        throw new ApiError("No active deck found. Generate one first.", 404);
      }

      const slide = active.deck.slides.find(
        (candidate) => candidate.id === slideId,
      );
      if (!slide) {
        throw new ApiError("Slide not found in the active deck.", 404);
      }

      const sourceIds = [
        ...new Set(slide.citations.map((citation) => citation.sourceId)),
      ];

      const chunks =
        sourceIds.length > 0
          ? await getChunksBySourceIds(uid, projectId, sourceIds)
          : [];

      const selected = selectPassagesForCitations(slide.citations, chunks, {
        maxPerCitation: 1,
        maxTotal: 8,
      }).map((match) => match.chunk as RetrievedChunk);

      const sourceMeta = new Map<string, { name: string; type: string | null }>();
      await Promise.all(
        sourceIds.map(async (sourceId) => {
          const snapshot = await projectRef
            .collection("sources")
            .doc(sourceId)
            .get();
          const data = snapshot.data();
          sourceMeta.set(sourceId, {
            name:
              typeof data?.name === "string" && data.name.trim()
                ? data.name
                : "Source",
            type: typeof data?.type === "string" ? data.type : null,
          });
        }),
      );

      const passages: SourcePassageResponse[] = selected.map((chunk) => ({
        id: chunk.chunkId,
        sourceId: chunk.sourceId,
        sourceName: sourceMeta.get(chunk.sourceId)?.name ?? "Source",
        sourceType: sourceMeta.get(chunk.sourceId)?.type ?? null,
        location: chunk.location,
        headingPath: chunk.headingPath,
        text: chunk.text,
      }));

      return NextResponse.json(
        { passages },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const active = await loadActiveDeck(projectRef);

    if (active) {
      const parsed = SlideDeckSchema.safeParse(active.data);
      if (!parsed.success) {
        throw new ApiError(
          "The active deck is invalid. Generate it again.",
          422,
        );
      }
    }

    const history = await loadDeckHistory(projectRef);

    return NextResponse.json(
      {
        deck: active
          ? serializeDeckResponse(
              SlideDeckSchema.parse(active.data),
              active.versionId,
              active.data,
            )
          : null,
        history,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return slidesErrorResponse(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request);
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
    const deadlineAt = createGenerationDeadline(maxDuration, "slides");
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
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = getAdminDb().batch();
      batch.set(versionRef, deckDoc);
      batch.set(projectRef.collection("decks").doc(ACTIVE_DECK_ID), {
        ...deckDoc,
        versionId,
      });
      await batch.commit();

      await markSlideProgress(projectRef, {
        stage: "completed",
        slidesCompleted: totalSlides,
        totalSlides,
        currentBatch: totalBatches,
        totalBatches,
        error: null,
      });

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(deck, versionId, deckDoc, now),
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
                progressError instanceof Error ? progressError.name : typeof progressError,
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
                refundError instanceof Error ? refundError.name : typeof refundError,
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

async function putHandler(request: NextRequest, context: RouteContext) {
  try {
    const token = await requireVerifiedToken(request);
    const uid = token.uid;
    const { projectId } = await context.params;

    const projectRef = await getProjectRef(uid, projectId);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError("Request body must be valid JSON.", 400);
    }

    const payload = body as Record<string, unknown>;
    const action = typeof payload.action === "string" ? payload.action : "";

    const active = await loadValidatedActiveDeck(projectRef);
    if (!active) {
      throw new ApiError("No active deck found. Generate one first.", 404);
    }

    const currentDeck = active.deck as SlideDeck & { versionId?: string };

    if (action === "save-edits") {
      const edits = payload.deck;
      if (!edits || typeof edits !== "object") {
        throw new ApiError("Edits must include a valid deck object.", 400);
      }

      const parsed = SlideDeckSchema.safeParse(edits);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue?.path.join(".");
        throw new ApiError(
          issue
            ? field
              ? `${field}: ${issue.message}`
              : issue.message
            : "Invalid deck data.",
          400,
        );
      }

      // Stored images are managed only by the image route. Keeping the
      // persisted value ignores client-supplied storage paths and prevents a
      // stale autosave from erasing a freshly uploaded image.
      const persistedImages = new Map(
        currentDeck.slides.map((slide) => [slide.id, slide.storedImage]),
      );
      const mergedSlides = parsed.data.slides.map((slide) => {
        const { storedImage: _clientImage, ...rest } = slide;
        void _clientImage;
        const persisted = persistedImages.get(slide.id);
        if (!persisted) return rest;
        const { displayUrl: _url, ...keep } = persisted;
        void _url;
        return { ...rest, storedImage: keep };
      });
      const mergedDeck = { ...parsed.data, slides: mergedSlides };

      const updatedDeck = {
        ...active.raw,
        ...mergedDeck,
        versionId: active.versionId,
      };

      const stored = await persistActiveDeck(
        projectRef,
        active.versionId,
        updatedDeck,
      );

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(
            {
              ...mergedDeck,
              versionId: active.versionId,
            } as SlideDeck,
            active.versionId,
            stored,
          ),
          history,
          message: "Deck edits saved.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "reorder-slides") {
      const slideIds = payload.slideIds;
      if (
        !Array.isArray(slideIds) ||
        slideIds.length !== currentDeck.slides.length ||
        !slideIds.every((id): id is string => typeof id === "string")
      ) {
        throw new ApiError(
          "slideIds must be an array matching the current slide count.",
          400,
        );
      }

      const slideMap = new Map(
        currentDeck.slides.map((slide) => [slide.id, slide]),
      );
      const reordered = slideIds.map((id, index) => {
        const slide = slideMap.get(id);
        if (!slide) throw new ApiError(`Slide ${id} not found.`, 400);
        return { ...slide, order: index };
      });

      const updatedDeck = {
        ...active.raw,
        ...currentDeck,
        slides: reordered,
      };

      const stored = await persistActiveDeck(
        projectRef,
        active.versionId,
        updatedDeck,
      );
      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(
            {
              ...currentDeck,
              slides: reordered,
              versionId: active.versionId,
            } as SlideDeck,
            active.versionId,
            stored,
          ),
          history,
          message: "Slides reordered.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "add-slide") {
      const newSlide = payload.slide as Slide;
      if (!newSlide || typeof newSlide !== "object") {
        throw new ApiError("New slide object is required.", 400);
      }

      const parsed = SlideDeckSchema.shape.slides.element.safeParse(newSlide);
      if (!parsed.success) {
        throw new ApiError("Invalid slide data.", 400);
      }

      const insertAt =
        typeof payload.at === "number"
          ? Math.min(Math.max(0, Math.floor(payload.at)), currentDeck.slides.length)
          : currentDeck.slides.length;
      const newSlides = [...currentDeck.slides];
      newSlides.splice(insertAt, 0, { ...parsed.data, order: insertAt });
      newSlides.forEach((slide, index) => {
        slide.order = index;
      });

      const updatedDeck = {
        ...active.raw,
        ...currentDeck,
        slides: newSlides,
      };

      const stored = await persistActiveDeck(
        projectRef,
        active.versionId,
        updatedDeck,
      );
      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(
            {
              ...currentDeck,
              slides: newSlides,
              versionId: active.versionId,
            } as SlideDeck,
            active.versionId,
            stored,
          ),
          history,
          message: "Slide added.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "delete-slide") {
      const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
      if (!slideId) throw new ApiError("slideId is required.", 400);

      const newSlides = currentDeck.slides.filter(
        (slide) => slide.id !== slideId,
      );
      if (newSlides.length === currentDeck.slides.length) {
        throw new ApiError("Slide not found.", 404);
      }
      const removedImage = currentDeck.slides.find(
        (slide) => slide.id === slideId,
      )?.storedImage;
      newSlides.forEach((slide, index) => {
        slide.order = index;
      });

      const updatedDeck = {
        ...active.raw,
        ...currentDeck,
        slides: newSlides,
      };

      const stored = await persistActiveDeck(
        projectRef,
        active.versionId,
        updatedDeck,
      );
      const history = await loadDeckHistory(projectRef);

      if (removedImage) {
        try {
          await deleteImagePrefix(slideImagePrefix(projectId, slideId));
          await projectRef.update({
            imageStorageBytes: FieldValue.increment(-removedImage.bytes),
          });
        } catch (cleanupError) {
          console.error(
            JSON.stringify({
              event: "slide_image_cleanup_failed",
              errorName:
                cleanupError instanceof Error
                  ? cleanupError.name
                  : typeof cleanupError,
            }),
          );
        }
      }

      return NextResponse.json(
        {
          deck: serializeDeckResponse(
            {
              ...currentDeck,
              slides: newSlides,
              versionId: active.versionId,
            } as SlideDeck,
            active.versionId,
            stored,
          ),
          history,
          message: "Slide deleted.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (action === "regenerate-slide") {
      const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
      const instruction =
        typeof payload.instruction === "string"
          ? payload.instruction.trim()
          : "";
      if (!slideId) throw new ApiError("slideId is required.", 400);
      if (!instruction) {
        throw new ApiError("Describe how the slide should change.", 400);
      }

      const { intake } = await loadIntakeAndGaps(projectRef);
      const reservation = await reserveQuota(uid, token, "regen");
      const shouldRefund = reservation?.status !== "bypassed";
      const deadlineAt = createGenerationDeadline(maxDuration, "slides");
      const requestId = getRequestId(request);

      try {
        const regenerated = await regenerateSlide({
          uid,
          projectId,
          deck: currentDeck,
          slideId,
          instruction,
          intake: intake ?? undefined,
          deadlineAt,
          requestId,
        });
        const { slide, provider, model, passagesUsed } = regenerated;

        const updatedDeck = {
          ...active.raw,
          ...currentDeck,
          slides: currentDeck.slides.map((candidate) =>
            candidate.id === slideId ? slide : candidate,
          ),
        };

        const stored = await persistActiveDeck(
          projectRef,
          active.versionId,
          updatedDeck,
        );
        const history = await loadDeckHistory(projectRef);

        return NextResponse.json(
          {
            deck: serializeDeckResponse(
              {
                ...currentDeck,
                slides: currentDeck.slides.map((candidate) =>
                  candidate.id === slideId ? slide : candidate,
                ),
                versionId: active.versionId,
              } as SlideDeck,
              active.versionId,
              stored,
            ),
            history,
            provider,
            model,
            passagesUsed,
            message: "Slide regenerated.",
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      } catch (error) {
        if (shouldRefund) {
          try {
            await refundQuota(uid, "regen");
          } catch (refundError) {
            console.error(
              JSON.stringify({
                event: "quota_refund_failed",
                action: "regen",
                requestId,
                errorName:
                  refundError instanceof Error ? refundError.name : typeof refundError,
              }),
            );
          }
        }
        throw error;
      }
    }

    if (action === "load-version") {
      const versionId =
        typeof payload.versionId === "string"
          ? payload.versionId.trim()
          : "";
      if (!versionId || versionId === ACTIVE_DECK_ID) {
        throw new ApiError(
          "Choose a saved deck version, not the active pointer.",
          400,
        );
      }

      const versionSnap = await projectRef
        .collection("decks")
        .doc(versionId)
        .get();
      if (!versionSnap.exists) {
        throw new ApiError("Deck version not found.", 404);
      }

      const versionData = versionSnap.data() ?? {};
      const parsedVersion = SlideDeckSchema.safeParse(versionData);
      if (!parsedVersion.success) {
        throw new ApiError("The selected deck version is invalid.", 422);
      }

      await projectRef.collection("decks").doc(ACTIVE_DECK_ID).set({
        ...versionData,
        ...parsedVersion.data,
        versionId,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const history = await loadDeckHistory(projectRef);

      return NextResponse.json(
        {
          deck: serializeDeckResponse(
            {
              ...parsedVersion.data,
              versionId,
            } as SlideDeck,
            versionId,
            versionData,
          ),
          history,
          message: "Version loaded as active deck.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    throw new ApiError(
      "Unknown action. Use 'save-edits', 'reorder-slides', 'add-slide', 'delete-slide', 'regenerate-slide', or 'load-version'.",
      400,
    );
  } catch (error) {
    return slidesErrorResponse(error);
  }
}

/**
 * Adds short-lived Storage read URLs to the deck in a response. Signed URLs
 * expire, so they are generated per request and never written to Firestore.
 */
async function withDisplayUrls(
  response: NextResponse,
  projectId: string,
): Promise<NextResponse> {
  if (!response.ok) return response;

  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    const deck = body.deck as { slides?: unknown } | null | undefined;
    if (
      !deck ||
      !Array.isArray(deck.slides) ||
      !deck.slides.some(
        (slide) => slide && typeof slide === "object" && "storedImage" in slide,
      )
    ) {
      return response;
    }

    const enriched = await attachDisplayUrls(
      projectId,
      deck as unknown as SlideDeck,
    );
    return NextResponse.json(
      { ...body, deck: enriched },
      { status: response.status, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "slide_display_url_failed",
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    );
    return response;
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { projectId } = await context.params;
  return withDisplayUrls(await getHandler(request, context), projectId);
}

export async function PUT(request: NextRequest, context: RouteContext) {
  const { projectId } = await context.params;
  return withDisplayUrls(await putHandler(request, context), projectId);
}
