import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { ApiError, requireVerifiedToken } from "@/lib/firebase/api-auth";
import { refundQuota, reserveQuota } from "@/lib/auth/quota";
import {
  deleteImagePrefix,
  slideImagePrefix,
} from "@/lib/images/slide-image-storage";
import { activateDeck, updateActiveDeck } from "@/lib/projects/deck-store";
import { stripUndefined } from "@/lib/firebase/strip-undefined";
import { regenerateSlide } from "@/lib/generation/slides";
import { getProjectRef } from "@/lib/outline/store";
import { createGenerationDeadline } from "@/lib/generation/deadline";
import { getRequestId } from "@/lib/api/request-id";
import { loadIntakeAndGaps } from "@/lib/outline/route-helpers";
import {
  SlideDeckSchema,
  type SlideDeck,
  type Slide,
} from "@/lib/validation/slide-schema";
import type { DecodedIdToken } from "firebase-admin/auth";
import {
  ACTIVE_DECK_ID,
  type RouteContext,
  SLIDES_MAX_DURATION,
  deckResponse,
  loadDeckHistory,
  loadValidatedActiveDeck,
  serializeDeckResponse,
  serializeStored,
  slidesErrorResponse,
} from "./deck-responses";

function renumber(slides: Slide[]): Slide[] {
  return slides.map((slide, index) => ({ ...slide, order: index }));
}

/**
 * Stored images are managed only by the image route. Keeping the persisted
 * value ignores client-supplied storage paths and prevents a stale autosave
 * from erasing a freshly uploaded image.
 */
export function withPersistedImages(edited: Slide[], stored: unknown): Slide[] {
  const persisted = new Map(
    (Array.isArray(stored) ? (stored as Slide[]) : []).map((slide) => [
      slide.id,
      slide,
    ]),
  );
  return edited.map((slide) => {
    const { storedImage: _clientImage, ...rest } = slide;
    void _clientImage;
    const saved = persisted.get(slide.id);
    const image = saved?.storedImage;
    if (!image) return rest;
    // The linked photo was copied in the background, but this tab has since
    // picked a different one.
    if (rest.image && !saved.image && image.source === "external" && rest.image.url !== image.sourceUrl) {
      return rest;
    }
    const { displayUrl: _url, ...keep } = image;
    void _url;
    return { ...rest, storedImage: keep };
  });
}

interface EditContext {
  request: NextRequest;
  token: DecodedIdToken;
  uid: string;
  projectId: string;
  projectRef: FirebaseFirestore.DocumentReference;
  payload: Record<string, unknown>;
  currentDeck: SlideDeck & { versionId?: string };
}

async function saveEdits({
  projectRef,
  payload,
}: EditContext): Promise<NextResponse> {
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

  const expectedRevision =
    typeof payload.revision === "number" && Number.isInteger(payload.revision)
      ? payload.revision
      : undefined;

  const saved = await updateActiveDeck(
    projectRef,
    ({ data }) => ({
      ...data,
      ...parsed.data,
      slides: withPersistedImages(parsed.data.slides, data.slides),
    }),
    { expectedRevision },
  );

  return NextResponse.json(
    { revision: saved.revision, message: "Deck edits saved." },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function reorderSlides({
  projectRef,
  payload,
  currentDeck,
}: EditContext): Promise<NextResponse> {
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

  const saved = await updateActiveDeck(projectRef, ({ data }) => {
    const slides = data.slides as Slide[];
    const slideMap = new Map(slides.map((slide) => [slide.id, slide]));
    if (slideMap.size !== slideIds.length) {
      throw new ApiError("The slides changed. Reload and try again.", 409);
    }
    return {
      ...data,
      slides: slideIds.map((id: string, index) => {
        const slide = slideMap.get(id);
        if (!slide) throw new ApiError(`Slide ${id} not found.`, 400);
        return { ...slide, order: index };
      }),
    };
  });
  return deckResponse(saved, "Slides reordered.");
}

async function addSlide({
  projectRef,
  payload,
}: EditContext): Promise<NextResponse> {
  const newSlide = payload.slide as Slide;
  if (!newSlide || typeof newSlide !== "object") {
    throw new ApiError("New slide object is required.", 400);
  }

  const parsed = SlideDeckSchema.shape.slides.element.safeParse(newSlide);
  if (!parsed.success) {
    throw new ApiError("Invalid slide data.", 400);
  }

  const saved = await updateActiveDeck(projectRef, ({ data }) => {
    const slides = [...(data.slides as Slide[])];
    const insertAt =
      typeof payload.at === "number"
        ? Math.min(Math.max(0, Math.floor(payload.at)), slides.length)
        : slides.length;
    slides.splice(insertAt, 0, parsed.data);
    return { ...data, slides: renumber(slides) };
  });
  return deckResponse(saved, "Slide added.");
}

async function deleteSlide({
  projectId,
  projectRef,
  payload,
}: EditContext): Promise<NextResponse> {
  const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
  if (!slideId) throw new ApiError("slideId is required.", 400);

  let removedImage: Slide["storedImage"];
  const saved = await updateActiveDeck(projectRef, ({ data }) => {
    const slides = data.slides as Slide[];
    const removed = slides.find((slide) => slide.id === slideId);
    if (!removed) throw new ApiError("Slide not found.", 404);
    removedImage = removed.storedImage;
    return {
      ...data,
      slides: renumber(slides.filter((slide) => slide.id !== slideId)),
    };
  });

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

  return deckResponse(saved, "Slide deleted.");
}

async function regenerateOneSlide({
  request,
  token,
  uid,
  projectId,
  projectRef,
  payload,
  currentDeck,
}: EditContext): Promise<NextResponse> {
  const slideId = typeof payload.slideId === "string" ? payload.slideId : "";
  const instruction =
    typeof payload.instruction === "string" ? payload.instruction.trim() : "";
  if (!slideId) throw new ApiError("slideId is required.", 400);
  if (!instruction) {
    throw new ApiError("Describe how the slide should change.", 400);
  }

  const { intake } = await loadIntakeAndGaps(projectRef);
  const reservation = await reserveQuota(uid, token, "regen");
  const shouldRefund = reservation?.status !== "bypassed";
  const deadlineAt = createGenerationDeadline(SLIDES_MAX_DURATION, "slides");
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

    // Generation takes a while. Only this slide is replaced, in the deck as
    // it is now, and a picture changed meanwhile is kept.
    const saved = await updateActiveDeck(projectRef, ({ data }) => {
      const slides = data.slides as Slide[];
      if (!slides.some((candidate) => candidate.id === slideId)) {
        throw new ApiError("This slide was removed meanwhile.", 409);
      }
      return {
        ...data,
        slides: slides.map((candidate) => {
          if (candidate.id !== slideId) return candidate;
          const { storedImage: _stale, ...rest } = slide;
          void _stale;
          return stripUndefined({
            ...rest,
            order: candidate.order,
            ...(candidate.storedImage
              ? { storedImage: candidate.storedImage }
              : {}),
          });
        }),
      };
    });

    return NextResponse.json(
      {
        deck: serializeStored(saved),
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
              refundError instanceof Error
                ? refundError.name
                : typeof refundError,
          }),
        );
      }
    }
    throw error;
  }
}

async function loadVersion({
  projectRef,
  payload,
}: EditContext): Promise<NextResponse> {
  const versionId =
    typeof payload.versionId === "string" ? payload.versionId.trim() : "";
  if (!versionId || versionId === ACTIVE_DECK_ID) {
    throw new ApiError(
      "Choose a saved deck version, not the active pointer.",
      400,
    );
  }

  const versionSnap = await projectRef.collection("decks").doc(versionId).get();
  if (!versionSnap.exists) {
    throw new ApiError("Deck version not found.", 404);
  }

  const versionData = versionSnap.data() ?? {};
  const parsedVersion = SlideDeckSchema.safeParse(versionData);
  if (!parsedVersion.success) {
    throw new ApiError("The selected deck version is invalid.", 422);
  }

  const stored = await activateDeck(projectRef, versionId, {
    ...versionData,
    ...parsedVersion.data,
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
        stored.data,
      ),
      history,
      message: "Version loaded as active deck.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

const EDIT_ACTIONS: Record<
  string,
  (context: EditContext) => Promise<NextResponse>
> = {
  "save-edits": saveEdits,
  "reorder-slides": reorderSlides,
  "add-slide": addSlide,
  "delete-slide": deleteSlide,
  "regenerate-slide": regenerateOneSlide,
  "load-version": loadVersion,
};

export async function putHandler(request: NextRequest, context: RouteContext) {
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

    const edit = Object.hasOwn(EDIT_ACTIONS, action)
      ? EDIT_ACTIONS[action]
      : undefined;
    if (edit) {
      return await edit({
        request,
        token,
        uid,
        projectId,
        projectRef,
        payload,
        currentDeck,
      });
    }

    throw new ApiError(
      "Unknown action. Use 'save-edits', 'reorder-slides', 'add-slide', 'delete-slide', 'regenerate-slide', or 'load-version'.",
      400,
    );
  } catch (error) {
    return slidesErrorResponse(error);
  }
}
